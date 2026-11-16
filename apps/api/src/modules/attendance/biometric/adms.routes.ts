import { Router, type Request, type Response } from "express";
import { logger } from "../../../lib/logger.js";
import { buildAdmsHandshakeResponse, parseAdmsAttlogBody } from "./adms.protocol.js";
import {
  getDeviceBySerialNumber,
  recordDeviceHeartbeat,
  recordRawPunches,
  processPendingPunches,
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

/**
 * Handshake endpoint: GET /iclock/cdata?SN=...&options=all
 */
admsRouter.get("/cdata", async (req: Request, res: Response) => {
  const sn = String(req.query.SN || req.query.sn || "").trim();
  if (!sn) {
    res.status(400).type("text/plain").send("ERROR: Missing SN");
    return;
  }

  const device = await getDeviceBySerialNumber(sn);
  if (!device) {
    logger.warn({ sn }, "[ADMS] Handshake rejected: Unregistered device");
    res.status(404).type("text/plain").send(`ERROR: Device ${sn} not registered in Kaarya`);
    return;
  }

  // Update device heartbeat and IP
  await recordDeviceHeartbeat(sn, getClientIp(req), {
    firmwareVersion: req.headers["user-agent"] || undefined,
  });

  const responseText = buildAdmsHandshakeResponse(sn, device.timezone);
  res.type("text/plain").send(responseText);
});

/**
 * Punch upload endpoint: POST /iclock/cdata?SN=...&table=ATTLOG
 */
admsRouter.post("/cdata", async (req: Request, res: Response) => {
  const sn = String(req.query.SN || req.query.sn || "").trim();
  const table = String(req.query.table || req.query.Table || "ATTLOG").toUpperCase();

  if (!sn) {
    res.status(400).type("text/plain").send("ERROR: Missing SN");
    return;
  }

  const device = await getDeviceBySerialNumber(sn);
  if (!device) {
    logger.warn({ sn }, "[ADMS] Punch upload rejected: Unregistered device");
    res.status(404).type("text/plain").send(`ERROR: Device ${sn} not registered in Kaarya`);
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
    const { insertedCount } = await recordRawPunches(device, punches);
    logger.info(
      { sn, count: punches.length, inserted: insertedCount, orgId: device.organizationId },
      "[ADMS] Raw punches recorded",
    );

    // Asynchronously process punches into attendance sessions without blocking machine ACK
    setImmediate(() => {
      void processPendingPunches(device.organizationId).catch((err) => {
        logger.error(
          { err, orgId: device.organizationId },
          "[ADMS] Error processing punches in background",
        );
      });
    });

    res.type("text/plain").send(`OK: ${punches.length}\n`);
    return;
  }

  res.type("text/plain").send("OK\n");
});

/**
 * Heartbeat & Command Poll: GET /iclock/getrequest?SN=...
 */
admsRouter.get("/getrequest", async (req: Request, res: Response) => {
  const sn = String(req.query.SN || req.query.sn || "").trim();
  if (sn) {
    await recordDeviceHeartbeat(sn, getClientIp(req));
  }
  // Currently no pending device commands; return OK
  res.type("text/plain").send("OK\n");
});

/**
 * Device Command ACK: POST /iclock/devicecmd?SN=...
 */
admsRouter.post("/devicecmd", async (req: Request, res: Response) => {
  const sn = String(req.query.SN || req.query.sn || "").trim();
  if (sn) {
    await recordDeviceHeartbeat(sn, getClientIp(req));
  }
  res.type("text/plain").send("OK\n");
});

/**
 * Machine registry check: GET /iclock/registry
 */
admsRouter.get("/registry", async (req: Request, res: Response) => {
  const sn = String(req.query.SN || req.query.sn || "").trim();
  if (sn) {
    await recordDeviceHeartbeat(sn, getClientIp(req));
  }
  res.type("text/plain").send("OK\n");
});

export default admsRouter;
