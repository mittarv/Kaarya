import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  // Not 5000: macOS Control Center binds that for AirPlay Receiver and answers
  // every request with a 403, which is a confusing first-run failure.
  PORT: z.coerce.number().int().positive().default(4000),

  DATABASE_URL: z.string().min(1),

  // Signs access tokens. Refresh tokens are opaque and stored hashed, so this
  // only needs to protect the short-lived access token.
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  ACCESS_TOKEN_TTL: z.string().default("15m"),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),

  // 32 bytes of hex. Encrypts SMTP passwords and OAuth client secrets at rest.
  // Generate with: openssl rand -hex 32
  CONFIG_ENCRYPTION_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, "CONFIG_ENCRYPTION_KEY must be 64 hex characters (32 bytes)"),

  WEB_APP_URL: z.url().default("http://localhost:3000"),
  ADMIN_APP_URL: z.url().default("http://localhost:3001"),

  // Optional instance-level overlays. When set they win over the database and
  // the admin UI shows the fields as read-only — see instance-settings.ts.
  // Environment values are never written into the database.
  SMTP_HOST: z.string().min(1).optional(),
  SMTP_PORT: z.coerce.number().int().positive().optional(),
  SMTP_ENCRYPTION: z.enum(["NONE", "STARTTLS", "TLS"]).optional(),
  SMTP_USERNAME: z.string().min(1).optional(),
  SMTP_PASSWORD: z.string().min(1).optional(),
  SMTP_FROM_EMAIL: z.email().optional(),
  SMTP_FROM_NAME: z.string().min(1).optional(),

  GOOGLE_CLIENT_ID: z.string().min(1).optional(),
  GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
  GOOGLE_ALLOWED_DOMAINS: z.string().min(1).optional(),
});

const parsed = envSchema
  // Partial configuration is worse than none: it looks configured but cannot
  // send, so fail at boot rather than at the first password reset.
  .refine((value) => value.SMTP_HOST === undefined || value.SMTP_FROM_EMAIL !== undefined, {
    message: "SMTP_FROM_EMAIL is required when SMTP_HOST is set",
    path: ["SMTP_FROM_EMAIL"],
  })
  .refine(
    (value) =>
      (value.GOOGLE_CLIENT_ID === undefined) === (value.GOOGLE_CLIENT_SECRET === undefined),
    {
      message: "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set together",
      path: ["GOOGLE_CLIENT_ID"],
    },
  )
  .safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues
    .map((issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`)
    .join("\n");
  throw new Error(`Invalid environment configuration:\n${issues}`);
}

export const env = parsed.data;
export type Env = typeof env;
