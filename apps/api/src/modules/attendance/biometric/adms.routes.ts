import { Router, type Request, type Response, type NextFunction } from "express";
import { logger } from "../../../lib/logger.js";
import {
  buildAdmsHandshakeResponse,
  parseAdmsAttlogBody,
  parseAdmsDeviceCmdBody,
} from "./adms.protocol.js";
import {
  acknowledgeDeviceCommands,
  getActiveDevicesBySerialNumber,
  getDeviceBySerialNumber,
  processPendingPunches,
  recordDeviceHeartbeat,
  recordRawPunches,
  takePendingDeviceCommands,
} from "./biometric.service.js";

const admsRouter = Router();

// Helper to extract client IP from req (respecting reverse proxies)
const getClientIp = (req: Request): string => {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string") {
    return forwarded.split(",")[0].trim();
  }
  return req.socket.remoteAddress || req.ip || "";
};

// In-memory sliding window rate limiter for ADMS endpoints: max 120 req/min per IP
const requestCounts = new Map<string, { count: number; resetAt: number }>();
const admsRateLimiter = (req: Request, res: Response, next: NextFunction) => {
  const ip = getClientIp(req);
  const now = Date.now();
  const entry = requestCounts.get(ip);

  if (!entry || now > entry.resetAt) {
    requestCounts.set(ip, { count: 1, resetAt: now + 60_000 });
    return next();
  }

  entry.count++;
  if (entry.count > 120) {
    logger.warn({ ip }, "[ADMS] Rate limit exceeded on /iclock");
    res.status(429).type("text/plain").send("ERROR: Rate limit exceeded\n");
    return;
  }

  next();
};

admsRouter.use(admsRateLimiter);

/**
 * Handshake: GET /iclock/cdata[|.aspx]?SN=...&options=all
 * eSSL / ZKTeco firmware often appends .aspx to ADMS paths.
 */
const handleCdataGet = async (req: Request, res: Response) => {
  const sn = String(req.query.SN || req.query.sn || "").trim();
  if (!sn) {
    res.status(400).type("text/plain").send("ERROR: Missing SN\n");
    return;
  }

  const device = await getDeviceBySerialNumber(sn);
  if (!device) {
    logger.warn({ sn }, "[ADMS] Handshake rejected: Unregistered device");
    res.status(404).type("text/plain").send(`ERROR: Device ${sn} not registered in Kaarya\n`);
    return;
  }

  const isModuleEnabled = device.organization.modules.some((m) => m.enabled);
  if (!isModuleEnabled) {
    logger.warn(
      { sn, orgId: device.organizationId },
      "[ADMS] Handshake rejected: Biometric module disabled",
    );
    res
      .status(403)
      .type("text/plain")
      .send(`ERROR: Biometric module is disabled for device ${sn}\n`);
    return;
  }

  if (device.status === "disabled") {
    logger.warn({ sn }, "[ADMS] Handshake rejected: Device disabled");
    res.status(403).type("text/plain").send(`ERROR: Device ${sn} is disabled in Kaarya\n`);
    return;
  }

  // Update device heartbeat and IP
  await recordDeviceHeartbeat(sn, getClientIp(req), {
    firmwareVersion: req.headers["user-agent"] || undefined,
    pushVersion: typeof req.query.pushver === "string" ? req.query.pushver : undefined,
  });

  const responseText = buildAdmsHandshakeResponse(
    sn,
    device.timezone,
    device.attlogStamp,
    device.operlogStamp,
  );
  res.type("text/plain").send(responseText);
};

/**
 * Punch upload: POST /iclock/cdata[|.aspx]?SN=...&table=ATTLOG
 * Guarantees all-or-nothing durable save before replying OK.
 */
const handleCdataPost = async (req: Request, res: Response) => {
  const sn = String(req.query.SN || req.query.sn || "").trim();
  const table = String(req.query.table || req.query.Table || "ATTLOG").toUpperCase();
  const incomingStamp = (req.query.Stamp || req.query.stamp || null) as string | null;

  if (!sn) {
    res.status(400).type("text/plain").send("ERROR: Missing SN\n");
    return;
  }

  const device = await getDeviceBySerialNumber(sn);
  if (!device) {
    logger.warn({ sn }, "[ADMS] Punch upload rejected: Unregistered device");
    res.status(404).type("text/plain").send(`ERROR: Device ${sn} not registered in Kaarya\n`);
    return;
  }

  const isModuleEnabled = device.organization.modules.some((m) => m.enabled);
  if (!isModuleEnabled) {
    logger.warn(
      { sn, orgId: device.organizationId },
      "[ADMS] Punch upload rejected: Biometric module disabled",
    );
    res
      .status(403)
      .type("text/plain")
      .send(`ERROR: Biometric module is disabled for device ${sn}\n`);
    return;
  }

  if (device.status === "disabled") {
    logger.warn({ sn }, "[ADMS] Punch upload rejected: Device disabled");
    res.status(403).type("text/plain").send(`ERROR: Device ${sn} is disabled in Kaarya\n`);
    return;
  }

  // Record heartbeat
  await recordDeviceHeartbeat(sn, getClientIp(req));

  // If table is OPERLOG or anything non-ATTLOG, acknowledge as OK
  if (table !== "ATTLOG") {
    res.type("text/plain").send("OK\n");
    return;
  }

  const rawBody = typeof req.body === "string" ? req.body : String(req.body ?? "");
  const punches = parseAdmsAttlogBody(rawBody, device.timezone);

  if (punches.length > 0) {
    try {
      const registeredDevices = await getActiveDevicesBySerialNumber(sn);
      if (registeredDevices.length === 0) {
        res.status(403).type("text/plain").send("ERROR: No active device registration\n");
        return;
      }
      // One ADMS upload is persisted for every organization sharing this physical device.
      // The transaction must finish for all of them before acknowledging the machine.
      const { insertedCount } = await recordRawPunches(registeredDevices, punches, incomingStamp);
      logger.info(
        {
          sn,
          count: punches.length,
          inserted: insertedCount,
          organizations: registeredDevices.length,
        },
        "[ADMS] Raw punches recorded",
      );

      // Asynchronously process punches into attendance sessions without blocking machine ACK
      for (const registeredDevice of registeredDevices) {
        setImmediate(() => {
          void processPendingPunches(registeredDevice.organizationId).catch((err) => {
            logger.error(
              { err, orgId: registeredDevice.organizationId },
              "[ADMS] Error processing punches in background",
            );
          });
        });
      }

      // Reply OK only after durable database commit
      res.type("text/plain").send(`OK: ${punches.length}\n`);
      return;
    } catch (err) {
      logger.error({ sn, err }, "[ADMS] Failed to record raw punches batch");
      res.status(500).type("text/plain").send("ERROR: Failed to save punches\n");
      return;
    }
  }

  res.type("text/plain").send("OK\n");
};

/**
 * Heartbeat & Command Poll: GET /iclock/getrequest[|.aspx]?SN=...
 * Serves pending ADMS commands (e.g. USERINFO name sync after Assign to Employee).
 * Withholds and retains queued commands when the device or biometric module is disabled.
 */
const handleGetRequest = async (req: Request, res: Response) => {
  const sn = String(req.query.SN || req.query.sn || "").trim();
  if (!sn) {
    res.type("text/plain").send("OK\n");
    return;
  }

  const device = await getDeviceBySerialNumber(sn);
  if (!device) {
    res.type("text/plain").send("OK\n");
    return;
  }

  const isModuleEnabled = device.organization.modules.some((m) => m.enabled);
  if (!isModuleEnabled || device.status === "disabled") {
    // Do not consume pending commands while access is gated — deliver after re-enable.
    res.type("text/plain").send("OK\n");
    return;
  }

  await recordDeviceHeartbeat(sn, getClientIp(req));
  const body = await takePendingDeviceCommands(sn);
  res.type("text/plain").send(body);
};

/**
 * Device Command ACK: POST /iclock/devicecmd[|.aspx]?SN=...
 */
const handleDeviceCmd = async (req: Request, res: Response) => {
  const sn = String(req.query.SN || req.query.sn || "").trim();
  if (sn) {
    await recordDeviceHeartbeat(sn, getClientIp(req));
    const rawBody = typeof req.body === "string" ? req.body : String(req.body ?? "");
    const acks = parseAdmsDeviceCmdBody(rawBody);
    if (acks.length > 0) {
      await acknowledgeDeviceCommands(sn, acks);
    }
  }
  res.type("text/plain").send("OK\n");
};

/**
 * Machine registry check: GET /iclock/registry[|.aspx]
 */
const handleRegistry = async (req: Request, res: Response) => {
  const sn = String(req.query.SN || req.query.sn || "").trim();
  if (sn) {
    await recordDeviceHeartbeat(sn, getClientIp(req));
  }
  res.type("text/plain").send("OK\n");
};

const runAsync =
  (handler: (req: Request, res: Response) => Promise<void>) =>
  (req: Request, res: Response, next: NextFunction) =>
    Promise.resolve(handler(req, res)).catch(next);

admsRouter.get(["/cdata", "/cdata.aspx"], runAsync(handleCdataGet));
admsRouter.post(["/cdata", "/cdata.aspx"], runAsync(handleCdataPost));
admsRouter.get(["/getrequest", "/getrequest.aspx"], runAsync(handleGetRequest));
admsRouter.post(["/devicecmd", "/devicecmd.aspx"], runAsync(handleDeviceCmd));
admsRouter.get(["/registry", "/registry.aspx"], runAsync(handleRegistry));

export default admsRouter;
