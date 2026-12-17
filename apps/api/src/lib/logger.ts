import { pino } from "pino";
import { env } from "../config/env.js";

export const logger = pino({
  level: env.NODE_ENV === "test" ? "silent" : "info",
  // Secrets must never reach the log stream, even by accident.
  redact: [
    "req.headers.authorization",
    "req.headers.cookie",
    "res.headers['set-cookie']",
    "req.body.password",
    "req.body.otp",
    "req.body.code",
    "*.apiKey",
    "*.apiKeyCipher",
    "*.verifierCipher",
    "*.codeVerifier",
    "req.body.state",
    "req.body.ticket",
    "req.body.verifier",
    "*.password",
    "*.passwordHash",
    "*.otp",
    "*.codeHash",
    "*.passwordCipher",
    "*.imapPasswordCipher",
    "*.clientSecret",
    "*.clientSecretCipher",
    "*.refreshToken",
    "*.tokenHash",
  ],
  transport:
    env.NODE_ENV === "development"
      ? { target: "pino-pretty", options: { colorize: true, translateTime: "HH:MM:ss" } }
      : undefined,
});
