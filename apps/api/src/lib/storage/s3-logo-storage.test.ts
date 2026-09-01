import { describe, expect, it, vi } from "vitest";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createS3LogoStorage } from "./s3-logo-storage.js";

describe("s3 logo storage", () => {
  it("uploads logos and returns public URLs", async () => {
    const send = vi.fn().mockResolvedValue({});
    const client = { send } as unknown as S3Client;
    const storage = createS3LogoStorage(
      {
        driver: "s3",
        bucket: "hrms-uploads",
        region: "auto",
        endpoint: "https://storage.googleapis.com",
        accessKeyId: "access-key",
        secretAccessKey: "secret-key",
        publicUrlBase: "https://storage.googleapis.com/hrms-uploads",
        forcePathStyle: false,
      },
      client,
    );

    const logoUrl = await storage.saveOrgLogo("org-1", Buffer.from("png"), "image/png");
    expect(logoUrl).toMatch(
      /^https:\/\/storage\.googleapis\.com\/hrms-uploads\/orgs\/org-1\/logo\.png\?v=\d+$/,
    );
    expect(storage.servesUploadsLocally()).toBe(false);

    expect(send).toHaveBeenCalledOnce();
    const command = send.mock.calls[0]?.[0];
    expect(command).toBeInstanceOf(PutObjectCommand);
    expect(command.input).toMatchObject({
      Bucket: "hrms-uploads",
      Key: "orgs/org-1/logo.png",
      ContentType: "image/png",
    });
  });
});
