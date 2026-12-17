# Logo storage

HRMS stores organization and company logos through a pluggable storage layer. Self-hosters can use **local disk** (default) or **S3-compatible object storage** (Google Cloud Storage, AWS S3, MinIO, Cloudflare R2, and similar providers).

The API uploads logos server-side. There is no browser-direct upload to the bucket.

## Drivers

| Driver  | Best for                                 | Entity and company logo route |
| ------- | ---------------------------------------- | ----------------------------- |
| `local` | Docker Compose, single VM, first install | `/api/branding`               |
| `s3`    | Production Kubernetes, multi-replica API | `/api/branding`               |

## Local disk (default)

No extra services required. Mount a volume at the upload root in production.

```env
STORAGE_DRIVER=local
UPLOAD_ROOT=uploads
```

Docker/Kubernetes example mount path: `/app/uploads`.

Logos are stored as:

- `uploads/orgs/{organizationId}/logo.{ext}`
- `uploads/orgs/{organizationId}/companies/{companyId}/logo.{ext}`

Public URLs stay same-origin:

- `/api/branding/orgs/{organizationId}/logo.png?v={timestamp}`

When using local storage on Kubernetes, run **one API replica** unless you use a ReadWriteMany volume. A ReadWriteOnce PVC forces `Recreate` deploys and blocks horizontal scaling.

## S3-compatible object storage

Use one driver for every S3-compatible provider. Configure the endpoint and credentials for your cloud.

Required variables when `STORAGE_DRIVER=s3`:

```env
STORAGE_DRIVER=s3
S3_BUCKET=hrms-uploads
S3_REGION=auto
S3_ACCESS_KEY_ID=
S3_SECRET_ACCESS_KEY=
S3_PUBLIC_URL_BASE=https://example.com/hrms-uploads
```

Optional:

```env
S3_ENDPOINT=
S3_FORCE_PATH_STYLE=false
```

`S3_PUBLIC_URL_BASE` identifies existing bucket URLs for entity and company logos and is used for uploaded avatar URLs. Set it to the bucket, CDN, or proxy prefix used by the instance. Entity and company images are served through `/api/branding` using the API’s storage credentials.

Object keys mirror the local layout:

- `orgs/{organizationId}/logo.{ext}`
- `orgs/{organizationId}/companies/{companyId}/logo.{ext}`

### Google Cloud Storage (Kaarya production)

1. Create a bucket, for example `karya-hrms-uploads`.
2. In GCS → **Interoperability**, create **HMAC keys** for S3-compatible access.
3. Give the API’s service account read and write access to the bucket.
4. Configure:

```env
STORAGE_DRIVER=s3
S3_BUCKET=karya-hrms-uploads
S3_REGION=auto
S3_ENDPOINT=https://storage.googleapis.com
S3_ACCESS_KEY_ID=<gcs-hmac-access-key>
S3_SECRET_ACCESS_KEY=<gcs-hmac-secret>
S3_PUBLIC_URL_BASE=https://storage.googleapis.com/karya-hrms-uploads
S3_FORCE_PATH_STYLE=false
```

You pay Google only. No AWS account is required.

### AWS S3

```env
STORAGE_DRIVER=s3
S3_BUCKET=hrms-uploads
S3_REGION=ap-south-1
S3_ACCESS_KEY_ID=<iam-access-key>
S3_SECRET_ACCESS_KEY=<iam-secret>
S3_PUBLIC_URL_BASE=https://hrms-uploads.s3.ap-south-1.amazonaws.com
```

Leave `S3_ENDPOINT` unset for native AWS endpoints.

### MinIO (self-hosted)

```env
STORAGE_DRIVER=s3
S3_BUCKET=hrms-uploads
S3_REGION=us-east-1
S3_ENDPOINT=http://minio:9000
S3_ACCESS_KEY_ID=minioadmin
S3_SECRET_ACCESS_KEY=minioadmin
S3_PUBLIC_URL_BASE=https://hrms.example.com/hrms-uploads
S3_FORCE_PATH_STYLE=true
```

Keep the MinIO endpoint reachable by the API. Avatar URLs use the configured public prefix.

## Reverse proxy

Same-origin routing in production:

| Path               | Target                       |
| ------------------ | ---------------------------- |
| `/api`             | HRMS API                     |
| `/uploads`         | HRMS API (local driver only) |
| `/`, `/superadmin` | HRMS frontend                |

Both drivers serve entity and company logos through `/api/branding`. The `/uploads` path is still used by older clients and locally stored avatars.

## Migrating from local disk to a bucket

1. Configure the `s3` driver in a staging environment.
2. Copy existing files from the upload volume to the bucket, preserving keys under `orgs/`.
3. Retain the existing public URL prefix or update stored `logoUrl` values if it changed.
4. Verify existing employee documents and logos with the bucket enabled, then remove the uploads PVC and scale beyond one replica.

## Limits

- Max logo size: 1.5 MB
- Allowed types: PNG, JPEG, WebP, SVG
- User avatars are still external OAuth profile URLs, not uploaded files

## Employee documents

Employee documents (PDF, DOCX, JPG, PNG) use the same `STORAGE_DRIVER` as logos. Files are **not** public URLs — they are downloaded through authenticated API routes.

Object keys:

- `orgs/{organizationId}/employees/{membershipId}/{uuid}.{ext}`

With `STORAGE_DRIVER=local`, blobs live under the same `UPLOAD_ROOT` tree as logos. With `STORAGE_DRIVER=s3`, the API reads and writes private objects in the configured bucket. If the bucket reports an object missing, the API checks the same key on the mounted `UPLOAD_ROOT`. Older documents can be previewed while the original file is available in either location.
