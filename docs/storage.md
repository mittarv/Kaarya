# Logo storage

HRMS stores organization and company logos through a pluggable storage layer. Self-hosters can use **local disk** (default) or **S3-compatible object storage** (Google Cloud Storage, AWS S3, MinIO, Cloudflare R2, and similar providers).

The API uploads logos server-side. There is no browser-direct upload to the bucket.

## Drivers

| Driver  | Best for                                 | API serves `/uploads`?                    |
| ------- | ---------------------------------------- | ----------------------------------------- |
| `local` | Docker Compose, single VM, first install | Yes                                       |
| `s3`    | Production Kubernetes, multi-replica API | No — logos are served from the bucket URL |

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

- `/uploads/orgs/{organizationId}/logo.png?v={timestamp}`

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

`S3_PUBLIC_URL_BASE` is the URL prefix returned in `logoUrl` after upload. It should match how browsers reach the object (bucket URL, CDN, or reverse proxy). Do not add a trailing slash.

Object keys mirror the local layout:

- `orgs/{organizationId}/logo.{ext}`
- `orgs/{organizationId}/companies/{companyId}/logo.{ext}`

### Google Cloud Storage (MittArv production)

1. Create a bucket, for example `mittarv-hrms-uploads`.
2. In GCS → **Interoperability**, create **HMAC keys** for S3-compatible access.
3. Grant the bucket public read access for logo objects, or front it with Cloud CDN.
4. Configure:

```env
STORAGE_DRIVER=s3
S3_BUCKET=mittarv-hrms-uploads
S3_REGION=auto
S3_ENDPOINT=https://storage.googleapis.com
S3_ACCESS_KEY_ID=<gcs-hmac-access-key>
S3_SECRET_ACCESS_KEY=<gcs-hmac-secret>
S3_PUBLIC_URL_BASE=https://storage.googleapis.com/mittarv-hrms-uploads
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

Put MinIO behind your reverse proxy if logos should be served on the same host.

## Reverse proxy

Same-origin routing in production:

| Path                               | Target                       |
| ---------------------------------- | ---------------------------- |
| `/api`                             | HRMS API                     |
| `/uploads`                         | HRMS API (local driver only) |
| `/`, `/superadmin`, `/landingpage` | HRMS frontend                |

When `STORAGE_DRIVER=s3`, logo URLs point at the bucket/CDN and `/uploads` is not used.

## Migrating from local disk to a bucket

1. Configure the `s3` driver in a staging environment.
2. Copy existing files from the upload volume to the bucket, preserving keys under `orgs/`.
3. Update stored `logoUrl` values if the public URL prefix changed.
4. Remove the uploads PVC and scale the API beyond one replica.

## Limits

- Max logo size: 1.5 MB
- Allowed types: PNG, JPEG, WebP, SVG
- User avatars are still external OAuth profile URLs, not uploaded files

## Employee documents

Employee documents (PDF, DOCX, JPG, PNG) use the same `STORAGE_DRIVER` as logos. Files are **not** public URLs — they are downloaded through authenticated API routes.

Object keys:

- `orgs/{organizationId}/employees/{membershipId}/{uuid}.{ext}`

With `STORAGE_DRIVER=local`, blobs live under the same `UPLOAD_ROOT` tree as logos. With `STORAGE_DRIVER=s3`, the API reads and writes private objects in the configured bucket using the same credentials.
