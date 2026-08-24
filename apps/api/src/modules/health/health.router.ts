import { Router } from "express";
import { prisma } from "../../lib/prisma.js";

export const healthRouter: Router = Router();

healthRouter.get("/", (_req, res) => {
  res.json({ status: "ok", uptime: process.uptime() });
});

/** Readiness probe: reports unhealthy when the database is unreachable. */
healthRouter.get("/ready", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: "ok", database: "reachable" });
  } catch {
    res.status(503).json({ status: "unavailable", database: "unreachable" });
  }
});
