import "dotenv/config";
import { z } from "zod";
import { parseStorageConfig } from "../lib/storage/storage-env.js";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),

  DATABASE_URL: z.string().min(1),
  DATABASE_HRMS_USER: z.string().optional(),
  DATABASE_HRMS_PASSWORD: z.string().optional(),
  DATABASE_HRMS_HOST: z.string().optional(),
  DATABASE_HRMS_PORT: z.string().optional(),
  DATABASE_HRMS_NAME: z.string().optional(),

  JWT_SECRET: z.string().min(16, "JWT_SECRET must be at least 16 characters"),

  WEB_APP_URL: z.url().default("http://localhost:3000"),
  SUPERADMIN_APP_URL: z.url().default("http://localhost:3000/superadmin"),
  APP_URL: z.string().optional(),

  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),

  /** Shared MittArv Google auth relay (Org Admin sign-in). Not used for entity Google. */
  GOOGLE_AUTH_RELAY_URL: z.url().optional(),
  GOOGLE_AUTH_RELAY_ISSUER_URL: z.url().optional(),

  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().optional(),
  SMTP_USERNAME: z.string().optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM_EMAIL: z.string().optional(),
  SMTP_FROM_NAME: z.string().optional(),
  LEAVE_EMAIL_SMTP_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  LEAVE_EMAIL_SMTP_HOSTNAME: z.string().trim().min(1).optional(),
  LEAVE_EMAIL_INBOUND_DOMAIN: z.string().trim().min(1).optional(),
  LEAVE_EMAIL_SMTP_TLS_KEY_FILE: z.string().optional(),
  LEAVE_EMAIL_SMTP_TLS_CERT_FILE: z.string().optional(),
});

const mysqlUrl = (
  user: string | undefined,
  password: string | undefined,
  host: string | undefined,
  port: string | undefined,
  name: string | undefined,
) => {
  if (!user || !password || !host || !name) return "";
  return `mysql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port || "3306"}/${name}`;
};

const withDatabase = {
  ...process.env,
  DATABASE_URL:
    process.env.DATABASE_URL ||
    mysqlUrl(
      process.env.DATABASE_HRMS_USER,
      process.env.DATABASE_HRMS_PASSWORD,
      process.env.DATABASE_HRMS_HOST,
      process.env.DATABASE_HRMS_PORT,
      process.env.DATABASE_HRMS_NAME,
    ),
};

const parsed = envSchema.safeParse(withDatabase);

if (!parsed.success) {
  const issues = parsed.error.issues
    .map((issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`)
    .join("\n");
  throw new Error(`Invalid environment configuration:\n${issues}`);
}

const data = parsed.data;
const smtpUser = data.SMTP_USERNAME || data.SMTP_USER || "";
const smtpPass = data.SMTP_PASSWORD || data.SMTP_PASS || "";

const storage = parseStorageConfig(process.env);

export const env = {
  ...data,
  nodeEnv: data.NODE_ENV,
  port: data.PORT,
  appUrl: data.APP_URL || data.WEB_APP_URL,
  jwtSecret: data.JWT_SECRET,
  databaseUrl: data.DATABASE_URL,
  storage,
  smtp: {
    host: data.SMTP_HOST ?? "smtp.gmail.com",
    port: data.SMTP_PORT ?? 587,
    user: smtpUser,
    pass: smtpPass,
    fromEmail: data.SMTP_FROM_EMAIL || smtpUser,
    fromName: data.SMTP_FROM_NAME ?? "Kaarya",
  },
  google: {
    clientId: data.GOOGLE_CLIENT_ID?.trim() || "",
    clientSecret: data.GOOGLE_CLIENT_SECRET?.trim() || "",
  },
  googleAuthRelay: {
    url: data.GOOGLE_AUTH_RELAY_URL?.replace(/\/$/, "") || "",
    issuer:
      (data.GOOGLE_AUTH_RELAY_ISSUER_URL || data.GOOGLE_AUTH_RELAY_URL)?.replace(/\/$/, "") || "",
  },
};

export type Env = typeof env;
