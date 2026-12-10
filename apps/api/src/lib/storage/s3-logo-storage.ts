import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
} from "@aws-sdk/client-s3";
import { assertLogoBuffer, LOGO_MAX_BYTES } from "./logo-mime.js";
import {
  companyLogoObjectKey,
  joinPublicUrl,
  orgLogoObjectKey,
  orgRasterLogoKey,
  userAvatarObjectKey,
  withCacheBust,
} from "./logo-keys.js";
import type { LogoStorage, S3StorageConfig } from "./types.js";

export const createS3Client = (config: S3StorageConfig) => {
  const clientConfig: S3ClientConfig = {
    region: config.region,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
    forcePathStyle: config.forcePathStyle,
  };

  if (config.endpoint) {
    clientConfig.endpoint = config.endpoint;
  }

  return new S3Client(clientConfig);
};

export const createS3LogoStorage = (
  config: S3StorageConfig,
  client: S3Client = createS3Client(config),
): LogoStorage => {
  const putLogo = async (objectKey: string, buffer: Buffer, mime: string) => {
    assertLogoBuffer(buffer, mime);
    await client.send(
      new PutObjectCommand({
        Bucket: config.bucket,
        Key: objectKey,
        Body: buffer,
        ContentType: mime,
        CacheControl: "public, max-age=86400",
      }),
    );
    return withCacheBust(joinPublicUrl(config.publicUrlBase, objectKey));
  };

  return {
    servesUploadsLocally: () => false,
    readOrgRasterLogo: async (organizationId, url) => {
      const key = orgRasterLogoKey(organizationId, url, config.publicUrlBase);
      if (!key) return null;
      const object = await client.send(
        new GetObjectCommand({
          Bucket: config.bucket,
          Key: key,
          Range: "bytes=0-" + LOGO_MAX_BYTES,
        }),
      );
      if (!object.Body) return null;
      const bytes = await object.Body.transformToByteArray();
      return bytes.length <= LOGO_MAX_BYTES ? Buffer.from(bytes) : null;
    },
    saveOrgLogo: (organizationId, buffer, mime) =>
      putLogo(orgLogoObjectKey(organizationId, mime), buffer, mime),
    saveCompanyLogo: (organizationId, companyId, buffer, mime) =>
      putLogo(companyLogoObjectKey(organizationId, companyId, mime), buffer, mime),
    saveUserAvatar: (userId, buffer, mime) =>
      putLogo(userAvatarObjectKey(userId, mime), buffer, mime),
  };
};
