import type { Readable } from "node:stream";

export type StorageDriverName = "local" | "s3";

export type LocalStorageConfig = {
  driver: "local";
  uploadRoot: string;
};

export type S3StorageConfig = {
  driver: "s3";
  bucket: string;
  region: string;
  endpoint?: string;
  accessKeyId: string;
  secretAccessKey: string;
  publicUrlBase: string;
  forcePathStyle: boolean;
};

export type StorageConfig = LocalStorageConfig | S3StorageConfig;

export interface LogoStorage {
  /** Whether the API should serve `/uploads` from local disk. */
  servesUploadsLocally(): boolean;
  /** Present only for the local driver; used by express.static. */
  localUploadsRoot?: string;
  saveOrgLogo(organizationId: string, buffer: Buffer, mime: string): Promise<string>;
  readOrgRasterLogo(organizationId: string, url: string): Promise<Buffer | null>;
  saveCompanyLogo(
    organizationId: string,
    companyId: string,
    buffer: Buffer,
    mime: string,
  ): Promise<string>;
  saveUserAvatar(userId: string, buffer: Buffer, mime: string): Promise<string>;
}

/** An open file: `size` is missing when the store does not report one. */
export type StoredFile = { stream: Readable; size?: number };

/** Private file blobs (employee documents). Served only through authenticated API routes. */
export interface BlobStorage {
  putObject(objectKey: string, buffer: Buffer, mime: string): Promise<void>;
  getObject(objectKey: string): Promise<Buffer>;
  /** Rejects when the file is missing, before any byte is read. */
  openObject(objectKey: string): Promise<StoredFile>;
  deleteObject(objectKey: string): Promise<void>;
}
