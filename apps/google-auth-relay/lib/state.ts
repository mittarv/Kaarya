import { SignJWT, jwtVerify, type JWTPayload } from "jose";
import { randomUUID } from "node:crypto";

export type StateClaims = {
  tenant_id: string;
  tenant_callback: string;
  nonce: string;
};

const encoder = new TextEncoder();

export const signStateJwt = async (
  claims: Omit<StateClaims, "nonce"> & { nonce?: string },
  secret: string,
  expiresIn = "5m",
) => {
  const nonce = claims.nonce ?? randomUUID();
  return await new SignJWT({
    tenant_id: claims.tenant_id,
    tenant_callback: claims.tenant_callback,
    nonce,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(encoder.encode(secret));
};

export const verifyStateJwt = async (
  token: string,
  secret: string,
): Promise<StateClaims & JWTPayload> => {
  const { payload } = await jwtVerify(token, encoder.encode(secret), {
    algorithms: ["HS256"],
  });
  const tenant_id = payload.tenant_id;
  const tenant_callback = payload.tenant_callback;
  const nonce = payload.nonce;
  if (
    typeof tenant_id !== "string" ||
    typeof tenant_callback !== "string" ||
    typeof nonce !== "string"
  ) {
    throw new Error("state JWT is missing required claims");
  }
  return { ...payload, tenant_id, tenant_callback, nonce };
};
