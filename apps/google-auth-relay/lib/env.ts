import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  GOOGLE_CLIENT_ID: z.string().min(1),
  GOOGLE_CLIENT_SECRET: z.string().min(1),
  GOOGLE_REDIRECT_URI: z.url(),
  RELAY_SIGNING_PRIVATE_KEY: z.string().min(1),
  RELAY_ISSUER_URL: z.url(),
  STATE_SIGNING_SECRET: z.string().min(32),
  BINDING_STORE_PATH: z.string().optional(),
});

export type RelayEnv = z.infer<typeof envSchema>;

let cached: RelayEnv | null = null;

export const loadRelayEnv = (source: NodeJS.ProcessEnv = process.env): RelayEnv => {
  if (cached && source === process.env) {
    return cached;
  }
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid google-auth-relay environment:\n${issues}`);
  }
  if (source === process.env) {
    cached = parsed.data;
  }
  return parsed.data;
};

/** Test helper — clears the process.env cache. */
export const resetRelayEnvCache = () => {
  cached = null;
};
