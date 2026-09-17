# Google OAuth — MittArv stage (`hrms-stage.mittarv.com`)

## Why a central URL

Open-source installs run on unknown hosts (`localhost`, customer domains). Google only allows
pre-registered redirect URIs. MittArv hosts **one** public callback origin so every install can
use the same Google client:

```text
Google → https://hrms-stage.mittarv.com/.../login/google/callback → app session
```

## GCP project

- Project: `mittarv-stage`
- Brand: MittArv HRMS Stage (org-internal; `@mittarv.com` only until External audience is enabled)

### Create / edit the Web client

In [Google Auth Platform → Clients](https://console.cloud.google.com/auth/clients?project=mittarv-stage):

1. Create **OAuth client** → Application type **Web application** (or edit the stage client).
2. Authorized redirect URIs:

| Audience                | Redirect URI                                                      |
| ----------------------- | ----------------------------------------------------------------- |
| Instance superadmin     | `https://hrms-stage.mittarv.com/superadmin/login/google/callback` |
| Entity users            | `https://hrms-stage.mittarv.com/login/google/callback`            |
| Local API/UI (optional) | `http://localhost:3000/superadmin/login/google/callback`          |
| Local entity (optional) | `http://localhost:3000/login/google/callback`                     |

3. Authorized JavaScript origins: `https://hrms-stage.mittarv.com`, `http://localhost:3000`.
4. Copy Client ID + Client Secret into the API environment (never commit secrets).

> Note: Clients created only via `gcloud iap oauth-clients` are IAP-oriented. Prefer a **Web application**
> client in Auth Platform so redirect URIs are editable.

## API environment

```bash
GOOGLE_OAUTH_PUBLIC_URL=https://hrms-stage.mittarv.com
GOOGLE_CLIENT_ID=...apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=GOCSPX-...
WEB_APP_URL=https://hrms-stage.mittarv.com
SUPERADMIN_APP_URL=https://hrms-stage.mittarv.com/superadmin
APP_URL=https://hrms-stage.mittarv.com
```

`GOOGLE_OAUTH_PUBLIC_URL` wins for OAuth redirect URIs only. Env Google credentials win over the
Superadmin → Authentication database settings.

## Product rules

| Who                 | Method                                                                                 |
| ------------------- | -------------------------------------------------------------------------------------- |
| Instance superadmin | Google only (once env/DB Google is configured)                                         |
| Entity users        | Email OTP by default                                                                   |
| Entity users        | Google when Superadmin enables Google for the entity (instance creds or per-org creds) |

## DNS

Point `hrms-stage.mittarv.com` at the stage frontend (same host serves `/`, `/superadmin`, `/api`).
Without DNS, Google can still be tested locally with the localhost redirect URIs above.


## Stage client (created)

- Name: **HRMS Stage Central Web**
- Client ID: `915957065699-thr49c29svgoojqpp5us2o6n4nj1rogd.apps.googleusercontent.com`
- Secret: store in deployment secrets / `apps/api/.env` only (never commit)
