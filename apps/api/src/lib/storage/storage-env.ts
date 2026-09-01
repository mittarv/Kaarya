import path from "node:path";
import { z } from "zod";
import type { StorageConfig } from "./types.js";

const trimOptional = (value: string | undefined) => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
};

const storageEnvSchema = z
  .object({
    STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
    UPLOAD_ROOT: z.string().default("uploads"),
    S3_BUCKET: z.string().optional(),
    S3_REGION: z.string().optional(),
    S3_ENDPOINT: z.string().optional(),
    S3_ACCESS_KEY_ID: z.string().optional(),
    S3_SECRET_ACCESS_KEY: z.string().optional(),
    S3_PUBLIC_URL_BASE: z.string().optional(),
    S3_FORCE_PATH_STYLE: z
      .enum(["true", "false", "1", "0"])
      .optional()
      .transform((value) => value === "true" || value === "1"),
  })
  .superRefine((data, ctx) => {
    if (data.STORAGE_DRIVER !== "s3") {
      return;
    }

    const requiredS3Keys = [
      "S3_BUCKET",
      "S3_REGION",
      "S3_ACCESS_KEY_ID",
      "S3_SECRET_ACCESS_KEY",
      "S3_PUBLIC_URL_BASE",
    ] as const;

    for (const key of requiredS3Keys) {
      if (!trimOptional(data[key])) {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: `${key} is required when STORAGE_DRIVER=s3`,
        });
      }
    }

    const publicUrlBase = trimOptional(data.S3_PUBLIC_URL_BASE);
    if (publicUrlBase && !URL.canParse(publicUrlBase)) {
      ctx.addIssue({
          code: "custom",
          path: ["S3_PUBLIC_URL_BASE"],
          message: "S3_PUBLIC_URL_BASE must be a valid absolute URL",
        });
    }
  });

export const parseStorageConfig = (env: NodeJS.ProcessEnv): StorageConfig => {
  const parsed = storageEnvSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid storage configuration:\n${issues}`);
  }

  const data = parsed.data;
  if (data.STORAGE_DRIVER === "local") {
    return {
      driver: "local",
      uploadRoot: path.resolve(process.cwd(), data.UPLOAD_ROOT),
    };
  }

  return {
    driver: "s3",
    bucket: data.S3_BUCKET!.trim(),
    region: data.S3_REGION!.trim(),
    endpoint: trimOptional(data.S3_ENDPOINT),
    accessKeyId: data.S3_ACCESS_KEY_ID!.trim(),
    secretAccessKey: data.S3_SECRET_ACCESS_KEY!.trim(),
    publicUrlBase: data.S3_PUBLIC_URL_BASE!.trim().replace(/\/+$/, ""),
    forcePathStyle: data.S3_FORCE_PATH_STYLE ?? false,
  };
};
