import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { logger } from "./lib/logger.js";
import { ensureDatabaseSchema } from "./lib/schema-sync.js";
import { migrateInlineLogos } from "./lib/uploads.js";
import { prisma } from "./lib/prisma.js";

await ensureDatabaseSchema();

const app = createApp();
const server = app.listen(env.port, () => {
  logger.info({ port: env.port, env: env.NODE_ENV }, "HRMS API listening");
  void migrateInlineLogos().catch((error) => {
    logger.warn({ err: error }, "Inline logo migration failed");
  });
});

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, "Shutting down");
  server.close();
  await prisma.$disconnect();
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
