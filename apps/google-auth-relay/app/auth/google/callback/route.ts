import { getBindingRepository } from "../../../../lib/binding";
import { loadRelayEnv } from "../../../../lib/env";
import { exchangeGoogleCode, verifyGoogleIdToken } from "../../../../lib/google";
import { logAuthEvent } from "../../../../lib/log";
import { clientIp, createTokenBucketLimiter } from "../../../../lib/rate-limit";
import { mintRelayJwt } from "../../../../lib/relay-jwt";
import { verifyStateJwt } from "../../../../lib/state";

const callbackLimiter = createTokenBucketLimiter({ capacity: 20, refillPerSecond: 0.5 });

export const GET = async (request: Request) => {
  const env = loadRelayEnv();
  const ip = clientIp(request.headers);
  const limited = callbackLimiter.take(ip);
  if (!limited.allowed) {
    logAuthEvent({
      event: "auth.google.callback",
      outcome: "rejected",
      reason: "rate_limited",
    });
    return Response.json(
      { error: "Too many requests" },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(limited.retryAfterMs / 1000)) },
      },
    );
  }

  const url = new URL(request.url);
  const code = url.searchParams.get("code")?.trim() ?? "";
  const state = url.searchParams.get("state")?.trim() ?? "";
  const oauthError = url.searchParams.get("error");

  if (oauthError) {
    logAuthEvent({
      event: "auth.google.callback",
      outcome: "rejected",
      reason: oauthError,
    });
    return Response.json({ error: "Google authorization was denied" }, { status: 400 });
  }

  if (!code || !state) {
    logAuthEvent({
      event: "auth.google.callback",
      outcome: "rejected",
      reason: "missing_code_or_state",
    });
    return Response.json({ error: "code and state are required" }, { status: 400 });
  }

  let stateClaims: Awaited<ReturnType<typeof verifyStateJwt>>;
  try {
    stateClaims = await verifyStateJwt(state, env.STATE_SIGNING_SECRET);
  } catch {
    logAuthEvent({
      event: "auth.google.callback",
      outcome: "rejected",
      reason: "invalid_or_expired_state",
    });
    return Response.json({ error: "Invalid or expired state" }, { status: 400 });
  }

  const bindings = getBindingRepository(env.BINDING_STORE_PATH);
  const bound = await bindings.get(stateClaims.tenant_id);
  if (!bound || bound !== stateClaims.tenant_callback) {
    logAuthEvent({
      event: "auth.google.callback",
      tenant_id: stateClaims.tenant_id,
      outcome: "rejected",
      reason: "callback_binding_mismatch",
    });
    return Response.json({ error: "Tenant callback binding mismatch" }, { status: 400 });
  }

  try {
    const idToken = await exchangeGoogleCode({
      code,
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      redirectUri: env.GOOGLE_REDIRECT_URI,
    });
    const profile = await verifyGoogleIdToken({
      idToken,
      clientId: env.GOOGLE_CLIENT_ID,
    });

    const token = await mintRelayJwt({
      privateKeyPem: env.RELAY_SIGNING_PRIVATE_KEY,
      issuer: env.RELAY_ISSUER_URL.replace(/\/$/, ""),
      tenantCallback: bound,
      claims: {
        sub: profile.sub,
        email: profile.email,
        email_verified: profile.email_verified,
        name: profile.name,
        hd: profile.hd,
      },
    });

    const destination = new URL(bound);
    destination.searchParams.set("token", token);

    logAuthEvent({
      event: "auth.google.callback",
      tenant_id: stateClaims.tenant_id,
      email: profile.email,
      outcome: "ok",
    });

    return Response.redirect(destination.toString(), 302);
  } catch (error) {
    logAuthEvent({
      event: "auth.google.callback",
      tenant_id: stateClaims.tenant_id,
      outcome: "error",
      reason: error instanceof Error ? error.message : "callback_failed",
    });
    return Response.json({ error: "Google sign-in failed" }, { status: 401 });
  }
};
