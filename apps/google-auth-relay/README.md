# Google Auth Relay

API-only Next.js service that lets any HRMS tenant offer Org Admin
"Sign in with Google" through one shared Google OAuth client.

## Endpoints

| Method | Path                     | Purpose                                               |
| ------ | ------------------------ | ----------------------------------------------------- |
| `GET`  | `/auth/google/start`     | Trust-on-first-use callback bind + redirect to Google |
| `GET`  | `/auth/google/callback`  | Google redirect URI; mints short-lived relay JWT      |
| `GET`  | `/.well-known/jwks.json` | Public EdDSA JWKS                                     |
| `GET`  | `/healthz`               | Liveness                                              |

## Local development

```bash
cp .env.example .env
# fill Google + signing secrets
pnpm --filter @hrms/google-auth-relay install
pnpm --filter @hrms/google-auth-relay dev
```

Default port: `4300`.

Point HRMS `GOOGLE_AUTH_RELAY_URL` / `GOOGLE_AUTH_RELAY_ISSUER_URL` at this origin.

## Tests

```bash
pnpm --filter @hrms/google-auth-relay test
```
