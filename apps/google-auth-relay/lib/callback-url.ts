export const isAllowedTenantCallback = (
  tenantCallback: string,
  nodeEnv: string,
): { ok: true; url: URL } | { ok: false; reason: string } => {
  let url: URL;
  try {
    url = new URL(tenantCallback);
  } catch {
    return { ok: false, reason: "tenant_callback must be a valid absolute URL" };
  }

  if (url.username || url.password) {
    return { ok: false, reason: "tenant_callback must not include credentials" };
  }

  if (url.protocol === "https:") {
    return { ok: true, url };
  }

  if (
    url.protocol === "http:" &&
    nodeEnv !== "production" &&
    (url.hostname === "localhost" || url.hostname === "127.0.0.1")
  ) {
    return { ok: true, url };
  }

  return {
    ok: false,
    reason:
      nodeEnv === "production"
        ? "tenant_callback must use https://"
        : "tenant_callback must use https:// (http://localhost allowed outside production)",
  };
};

/** Audience claim: scheme-less host (includes port when present). */
export const audienceFromCallback = (tenantCallback: string): string => {
  const url = new URL(tenantCallback);
  return url.host;
};
