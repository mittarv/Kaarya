import { readFileSync } from "node:fs";
import { isIP } from "node:net";
import { authenticate } from "mailauth";
import { SMTPServer, type SMTPServerSession } from "smtp-server";
import { env } from "../../config/env.js";
import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";
import { receiveDirectLeaveEmail } from "./leave-by-email.service.js";

const MAX_MESSAGE_BYTES = 1024 * 1024;
const RATE_WINDOW_MS = 60_000;
const MAX_MESSAGES_PER_ENTITY_PER_WINDOW = 30;
const MAX_RATE_BUCKETS = 5_000;
const MAX_CONNECTIONS_PER_IP = 10;
const entityRateWindows = new Map<string, { startedAt: number; count: number }>();
const activeConnectionsByIp = new Map<string, number>();
const admittedSessions = new WeakSet<SMTPServerSession>();
let receiver: SMTPServer | null = null;
let receiverReady = false;
export const isLeaveEmailSmtpReady = () => receiverReady;

const smtpError = (code: number, message: string) =>
  Object.assign(new Error(message), { responseCode: code });

const withinEntityRateLimit = (entityId: string, now = Date.now()) => {
  if (entityRateWindows.size >= MAX_RATE_BUCKETS) {
    for (const [id, bucket] of entityRateWindows) {
      if (bucket.startedAt + RATE_WINDOW_MS <= now) entityRateWindows.delete(id);
    }
  }
  const current = entityRateWindows.get(entityId);
  if (!current || current.startedAt + RATE_WINDOW_MS <= now) {
    if (entityRateWindows.size >= MAX_RATE_BUCKETS) return false;
    entityRateWindows.set(entityId, { startedAt: now, count: 1 });
    return true;
  }
  if (current.count >= MAX_MESSAGES_PER_ENTITY_PER_WINDOW) return false;
  current.count += 1;
  return true;
};

const isLocalTest = (session: SMTPServerSession) =>
  env.NODE_ENV !== "production" &&
  ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(session.remoteAddress);

const authenticatedSender = async (source: Buffer, session: SMTPServerSession) => {
  if (isLocalTest(session)) return true;
  if (!isIP(session.remoteAddress)) return false;
  const result = await authenticate(source, {
    ip: session.remoteAddress,
    helo: session.hostNameAppearsAs,
    sender: session.envelope.mailFrom ? session.envelope.mailFrom.address : "",
    mta: env.LEAVE_EMAIL_SMTP_HOSTNAME,
    disableBimi: true,
  });
  if (
    ["temperror", "temperr"].includes(result.dmarc ? result.dmarc.status.result : "") ||
    ["temperror", "temperr"].includes(result.spf ? result.spf.status.result : "")
  ) {
    throw smtpError(451, "Sender authentication temporarily unavailable.");
  }
  return (
    (result.dmarc && result.dmarc.status.result === "pass") ||
    result.dkim.results.some(
      (signature) => signature.status.result === "pass" && Boolean(signature.status.aligned),
    )
  );
};

const configuredEntity = async (address: string) => {
  const matches = await prisma.leaveByEmailSettings.findMany({
    where: {
      OR: [
        { sourceMode: "group", inboundAddress: address.toLowerCase() },
        { sourceMode: "smtp", aliasAddress: address.toLowerCase() },
      ],
      entity: { modules: { some: { moduleId: "leave_by_email", enabled: true } } },
    },
    select: { entityId: true },
    take: 2,
  });
  return matches.length === 1 ? matches[0] : null;
};

/** Optional SMTP listener. Point only the dedicated leave domain's MX record at this host. */
export const startLeaveEmailSmtp = () => {
  const port = env.LEAVE_EMAIL_SMTP_PORT;
  if (!port || receiver) return;
  const keyPath = env.LEAVE_EMAIL_SMTP_TLS_KEY_FILE;
  const certPath = env.LEAVE_EMAIL_SMTP_TLS_CERT_FILE;
  if (env.NODE_ENV === "production" && (!keyPath || !certPath)) {
    throw new Error("Leave email SMTP needs a TLS certificate and private key in production.");
  }
  if (Boolean(keyPath) !== Boolean(certPath)) {
    throw new Error("Set both leave email SMTP TLS file paths, or neither.");
  }
  const server = new SMTPServer({
    name: env.LEAVE_EMAIL_SMTP_HOSTNAME || "localhost",
    authOptional: true,
    disabledCommands: keyPath ? ["AUTH"] : ["AUTH", "STARTTLS"],
    ...(keyPath && certPath ? { key: readFileSync(keyPath), cert: readFileSync(certPath) } : {}),
    size: MAX_MESSAGE_BYTES,
    maxClients: 30,
    socketTimeout: 60_000,
    onConnect(session, callback) {
      const ip = session.remoteAddress;
      const active = activeConnectionsByIp.get(ip) ?? 0;
      if (active >= MAX_CONNECTIONS_PER_IP) {
        callback(smtpError(421, "Too many connections from this mail server. Please retry."));
        return;
      }
      activeConnectionsByIp.set(ip, active + 1);
      admittedSessions.add(session);
      callback();
    },
    onClose(session) {
      if (admittedSessions.delete(session)) {
        const ip = session.remoteAddress;
        const active = activeConnectionsByIp.get(ip) ?? 0;
        if (active <= 1) activeConnectionsByIp.delete(ip);
        else activeConnectionsByIp.set(ip, active - 1);
      }
    },
    onRcptTo(address, session, callback) {
      if (session.envelope.rcptTo.length) {
        callback(smtpError(452, "Only one recipient is allowed per message."));
        return;
      }
      void configuredEntity(address.address)
        .then((entity) =>
          callback(entity ? null : smtpError(550, "Leave address is not configured.")),
        )
        .catch(() => callback(smtpError(451, "Temporary receiver error.")));
    },
    onData(stream, session, callback) {
      void (async () => {
        const chunks: Buffer[] = [];
        let length = 0;
        for await (const chunk of stream) {
          length += chunk.length;
          if (length <= MAX_MESSAGE_BYTES) chunks.push(Buffer.from(chunk));
        }
        if (length > MAX_MESSAGE_BYTES || stream.sizeExceeded) {
          callback(smtpError(552, "Leave email is too large."));
          return;
        }
        const recipient = session.envelope.rcptTo[0]?.address;
        const entity = recipient ? await configuredEntity(recipient) : null;
        if (!entity) {
          callback(smtpError(550, "Leave address is not configured."));
          return;
        }
        const source = Buffer.concat(chunks);
        if (!(await authenticatedSender(source, session))) {
          callback(smtpError(550, "Sender email authentication failed."));
          return;
        }
        if (!withinEntityRateLimit(entity.entityId)) {
          callback(smtpError(451, "Too many leave emails were received. Please retry shortly."));
          return;
        }
        const received = await receiveDirectLeaveEmail({
          organizationId: entity.entityId,
          source,
        });
        callback(received ? null : smtpError(550, "Leave by email is disabled."));
      })().catch((error: unknown) => {
        logger.warn("Leave email SMTP delivery failed");
        callback(
          error instanceof Error && "responseCode" in error
            ? error
            : smtpError(451, "Temporary receiver error. Please retry."),
        );
      });
    },
  });
  server.on("error", (error) => {
    receiverReady = false;
    logger.error({ err: error }, "Leave email SMTP listener error");
  });
  server.listen(port, "0.0.0.0", () => {
    receiverReady = true;
    logger.info({ port, hostname: env.LEAVE_EMAIL_SMTP_HOSTNAME }, "Leave email SMTP listening");
  });
  receiver = server;
};

export const stopLeaveEmailSmtp = () => {
  receiverReady = false;
  receiver?.close();
  receiver = null;
};
