// Standalone hosted service. Self-hosted Kaarya installations run the ordinary API.
import "dotenv/config";
import express, { type ErrorRequestHandler } from "express";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import { relayPath } from "./modules/payroll/billables-handoff.js";
import { createBillablesRelay } from "./modules/payroll/billables-relay.routes.js";

const secret = process.env.BILLABLES_PARTNER_SECRET;
if (!secret) throw new Error("Provision the hosted service's Billables partner credential.");
const app = express();
app.disable("x-powered-by");
app.use(helmet(), cookieParser(), express.json({ limit: "8kb" }));
app.get("/health", (_req, res) => res.sendStatus(200));
app.use(relayPath, createBillablesRelay(secret));
const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  const status = err.name === "ZodError" ? 400 : Number(err.status) || 502;
  res
    .status(status >= 400 && status <= 599 ? status : 502)
    .send("Billables could not complete this connection. Return to Kaarya and try again.");
};
app.use(errorHandler);
app.listen(Number(process.env.PORT || 4301));
