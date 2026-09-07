import { spawn } from "node:child_process";
import { env } from "../config/env.js";
import { logger } from "./logger.js";

const runPrismaCommand = async (args: string[]) =>
  await new Promise<void>((resolve, reject) => {
    const child = spawn("pnpm", ["exec", "prisma", ...args], {
      cwd: process.cwd(),
      env: process.env,
      stdio: "inherit",
    });

    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`prisma ${args.join(" ")} exited with code ${code ?? "unknown"}`));
    });
  });

export const ensureDatabaseSchema = async (): Promise<void> => {
  if (env.dbSchemaSyncMode === "off") return;

  const args = env.dbSchemaSyncMode === "push" ? ["db", "push"] : ["migrate", "deploy"];

  logger.info({ mode: env.dbSchemaSyncMode }, "Ensuring database schema before startup");
  await runPrismaCommand(args);
  logger.info({ mode: env.dbSchemaSyncMode }, "Database schema is ready");
};
