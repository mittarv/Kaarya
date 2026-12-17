import { createHash } from "node:crypto";
import { z } from "zod";
import { badRequest } from "../../lib/errors.js";

export const nonce = z.string().regex(/^[\w-]{43}$/);
export const relayPath = "/api/integrations/billables";
export const returnPath = "/superadmin/integrations/billables/callback";

export function webOrigin(value: string | undefined) {
  let url: URL;
  try {
    url = new URL(value ?? "");
  } catch {
    throw badRequest("A valid Kaarya installation origin is required.");
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.origin !== value || (url.protocol !== "https:" && !(local && url.protocol === "http:"))) {
    throw badRequest("Kaarya connections require HTTPS or localhost.");
  }
  return url.origin;
}

export function partnerEntity(origin: string, entity: string) {
  return createHash("sha256")
    .update(origin + "\n" + entity)
    .digest("base64url");
}
