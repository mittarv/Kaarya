import { describe, expect, it } from "vitest";
import { parseStorageConfig } from "./storage-env.js";

describe("storage env", () => {
  it("defaults to local storage", () => {
    const config = parseStorageConfig({});
    expect(config).toEqual({
      driver: "local",
      uploadRoot: expect.stringContaining("uploads"),
    });
  });

  it("parses s3 storage settings", () => {
    const config = parseStorageConfig({
      STORAGE_DRIVER: "s3",
      S3_BUCKET: "hrms-uploads",
      S3_REGION: "auto",
      S3_ENDPOINT: "https://storage.googleapis.com",
      S3_ACCESS_KEY_ID: "access-key",
      S3_SECRET_ACCESS_KEY: "secret-key",
      S3_PUBLIC_URL_BASE: "https://storage.googleapis.com/hrms-uploads/",
      S3_FORCE_PATH_STYLE: "false",
    });

    expect(config).toEqual({
      driver: "s3",
      bucket: "hrms-uploads",
      region: "auto",
      endpoint: "https://storage.googleapis.com",
      accessKeyId: "access-key",
      secretAccessKey: "secret-key",
      publicUrlBase: "https://storage.googleapis.com/hrms-uploads",
      forcePathStyle: false,
    });
  });

  it("requires s3 credentials when driver is s3", () => {
    expect(() =>
      parseStorageConfig({
        STORAGE_DRIVER: "s3",
      }),
    ).toThrow(/S3_BUCKET is required/);
  });
});
