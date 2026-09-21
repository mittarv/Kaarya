import { getBindingRepository } from "../../../../lib/binding";
import { isAllowedTenantCallback } from "../../../../lib/callback-url";
import { resolveTenantCallback } from "../../../../lib/binding/resolve";
import { loadRelayEnv } from "../../../../lib/env";
import { googleAuthorizeUrl } from "../../../../lib/google";
import { logAuthEvent } from "../../../../lib/log";
import { clientIp, createTokenBucketLimiter } from "../../../../lib/rate-limit";
import { signStateJwt } from "../../../../lib/state";

const startLimiter = createTokenBucketLimiter({ capacity: 20, refillPerSecond: 0.5 });

export const GET = async (request: Request) => {
  const env = loadRelayEnv();
  const ip = clientIp(request.headers);
  const limited = startLimiter.take(ip);
  if (!limited.allowed) {
    logAuthEvent({
      event: "auth.google.start",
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
  const tenantId = url.searchParams.get("tenant_id")?.trim() ?? "";
  const tenantCallback = url.searchParams.get("tenant_callback")?.trim() ?? "";

  if (!tenantId || !tenantCallback) {
    logAuthEvent({
      event: "auth.google.start",
      outcome: "rejected",
      reason: "missing_params",
    });
    return Response.json(
      { error: "tenant_id and tenant_callback are required" },
      { status: 400 },
    );
  }

  const callbackCheck = isAllowedTenantCallback(tenantCallback, env.NODE_ENV);
  if (!callbackCheck.ok) {
    logAuthEvent({
      event: "auth.google.start",
      tenant_id: tenantId,
      outcome: "rejected",
      reason: callbackCheck.reason,
    });
    return Response.json({ error: callbackCheck.reason }, { status: 400 });
  }

  const bindings = getBindingRepository(env.BINDING_STORE_PATH);
  const binding = await resolveTenantCallback({
    get: (id) => bindings.get(id),
    bindIfAbsent: (id, cb) => bindings.bindIfAbsent(id, cb),
    tenantId,
    tenantCallback,
  });
  if (!binding.ok) {
    logAuthEvent({
      event: "auth.google.start",
      tenant_id: tenantId,
      outcome: "rejected",
      reason: binding.reason,
    });
    return Response.json({ error: binding.reason }, { status: 400 });
  }

  const state = await signStateJwt(
    { tenant_id: tenantId, tenant_callback: binding.callback },
    env.STATE_SIGNING_SECRET,
  );

  const authorizeUrl = googleAuthorizeUrl({
    clientId: env.GOOGLE_CLIENT_ID,
    redirectUri: env.GOOGLE_REDIRECT_URI,
    state,
  });

  logAuthEvent({
    event: "auth.google.start",
    tenant_id: tenantId,
    outcome: "ok",
  });

  return Response.redirect(authorizeUrl, 302);
};
