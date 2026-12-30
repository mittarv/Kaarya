import type { Readable } from "node:stream";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  type S3Client,
} from "@aws-sdk/client-s3";
import { createS3Client } from "./s3-logo-storage.js";
import type { BlobStorage, S3StorageConfig } from "./types.js";

const streamToBuffer = async (body: unknown): Promise<Buffer> => {
  if (!body) {
    throw new Error("Object not found.");
  }
  if (Buffer.isBuffer(body)) {
    return body;
  }
  if (body instanceof Uint8Array) {
    return Buffer.from(body);
  }
  if (typeof body === "object" && body !== null && Symbol.asyncIterator in body) {
    const chunks: Buffer[] = [];
    for await (const chunk of body as AsyncIterable<Uint8Array | Buffer | string>) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  }
  throw new Error("Unsupported object body.");
};

export const createS3BlobStorage = (
  config: S3StorageConfig,
  client: S3Client = createS3Client(config),
): BlobStorage => ({
  putObject: async (objectKey, buffer, mime) => {
    await client.send(
      new PutObjectCommand({
        Bucket: config.bucket,
        Key: objectKey,
        Body: buffer,
        ContentType: mime,
      }),
    );
  },
  getObject: async (objectKey) => {
    const response = await client.send(
      new GetObjectCommand({
        Bucket: config.bucket,
        Key: objectKey,
      }),
    );
    return streamToBuffer(response.Body);
  },
  openObject: async (objectKey) => {
    const response = await client.send(
      new GetObjectCommand({ Bucket: config.bucket, Key: objectKey }),
    );
    if (!response.Body) throw new Error("Object not found.");
    return { stream: response.Body as Readable, size: response.ContentLength };
  },
  deleteObject: async (objectKey) => {
    await client.send(
      new DeleteObjectCommand({
        Bucket: config.bucket,
        Key: objectKey,
      }),
    );
  },
});
