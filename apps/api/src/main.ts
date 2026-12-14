import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { logger } from "./lib/logger.js";
import { migrateInlineLogos } from "./lib/uploads.js";
import { prisma } from "./lib/prisma.js";
import {
  startNotificationDispatcher,
  stopNotificationDispatcher,
} from "./modules/notifications/dispatcher.js";
import {
  startAnnouncementScheduler,
  stopAnnouncementScheduler,
} from "./modules/knowledge/knowledge.service.js";
import { startLeaveEmailSmtp, stopLeaveEmailSmtp } from "./modules/leave/leave-by-email.smtp.js";
import {
  startLeaveByEmailPoller,
  stopLeaveByEmailPoller,
} from "./modules/leave/leave-by-email.service.js";

const app = createApp();
const server = app.listen(env.port, () => {
  logger.info({ port: env.port, env: env.NODE_ENV }, "HRMS API listening");
  void migrateInlineLogos().catch((error) => {
    logger.warn({ err: error }, "Inline logo migration failed");
  });
  startNotificationDispatcher();
  startAnnouncementScheduler();
  startLeaveEmailSmtp();
  startLeaveByEmailPoller();
});

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, "Shutting down");
  stopNotificationDispatcher();
  stopAnnouncementScheduler();
  stopLeaveEmailSmtp();
  stopLeaveByEmailPoller();
  server.close();
  await prisma.$disconnect();
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
