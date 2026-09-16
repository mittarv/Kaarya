import { Router } from "express";
import { env } from "../../config/env.js";
import { logger } from "../../lib/logger.js";
import { createRateLimiter } from "../../lib/rate-limit.js";

const ANALYTICS_EVENTS = new Set([
  "admin_signup_page_viewed",
  "admin_signup_started",
  "admin_signup_validation_error",
  "admin_signup_submitted",
  "admin_signup_failed",
  "admin_signup_success",
  "admin_signup_duplicate_email",
  "admin_signup_duplicate_organization",
  "admin_signup_company_details_started",
]);

const SENSITIVE = /password|secret|token|hash|authorization|\botp\b/i;

const eventsRouter = Router();
const limiter = createRateLimiter({
  windowMs: 60_000,
  max: env.NODE_ENV === "development" ? 300 : 40,
  message: "Too many attempts. Please try again in a few minutes.",
});

eventsRouter.post("/", limiter, (req, res) => {
  const event = typeof req.body?.event === "string" ? req.body.event : "";
  if (!ANALYTICS_EVENTS.has(event)) {
    res.status(400).json({ success: false, message: "Unknown event." });
    return;
  }

  const raw =
    req.body?.properties && typeof req.body.properties === "object" ? req.body.properties : {};
  const properties = Object.fromEntries(
    Object.entries(raw as Record<string, unknown>).filter(([key]) => !SENSITIVE.test(key)),
  );

  logger.info({ analytics: true, event, properties, source: "web" }, "analytics event");
  res.status(202).json({ success: true });
});

export default eventsRouter;
