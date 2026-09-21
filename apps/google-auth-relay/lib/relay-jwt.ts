import { exportJWK, importPKCS8, SignJWT, jwtVerify, createLocalJWKSet, type JWK } from "jose";
import { createHash, createPrivateKey, createPublicKey, randomUUID } from "node:crypto";
import { audienceFromCallback } from "./callback-url";

export type RelayTokenClaims = {
  sub: string;
  email: string;
  email_verified: boolean;
  name?: string;
  hd?: string;
};

let privateKeyCache: CryptoKey | null = null;
let publicJwkCache: JWK | null = null;
let kidCache: string | null = null;

const normalizePem = (value: string) => value.replace(/\\n/g, "\n").trim();

export const loadRelayPrivateKey = async (pem: string): Promise<CryptoKey> => {
  if (privateKeyCache) {
    return privateKeyCache;
  }
  privateKeyCache = (await importPKCS8(normalizePem(pem), "EdDSA", {
    extractable: true,
  })) as CryptoKey;
  return privateKeyCache;
};

export const relayKeyId = (publicJwk: JWK): string => {
  const material = JSON.stringify({
    crv: publicJwk.crv,
    kty: publicJwk.kty,
    x: publicJwk.x,
  });
  return createHash("sha256").update(material).digest("hex").slice(0, 16);
};

export const getRelayPublicJwk = async (privateKeyPem: string): Promise<JWK> => {
  if (publicJwkCache && kidCache) {
    return { ...publicJwkCache, kid: kidCache, alg: "EdDSA", use: "sig" };
  }
  const nodePrivate = createPrivateKey(normalizePem(privateKeyPem));
  const nodePublic = createPublicKey(nodePrivate);
  const publicJwk = await exportJWK(nodePublic);
  const kid = relayKeyId(publicJwk);
  publicJwkCache = publicJwk;
  kidCache = kid;
  return { ...publicJwk, kid, alg: "EdDSA", use: "sig" };
};

export const mintRelayJwt = async (input: {
  privateKeyPem: string;
  issuer: string;
  tenantCallback: string;
  claims: RelayTokenClaims;
  expiresIn?: string;
}) => {
  const key = await loadRelayPrivateKey(input.privateKeyPem);
  const publicJwk = await getRelayPublicJwk(input.privateKeyPem);
  const aud = audienceFromCallback(input.tenantCallback);
  const payload: Record<string, unknown> = {
    email: input.claims.email,
    email_verified: input.claims.email_verified,
  };
  if (input.claims.name) {
    payload.name = input.claims.name;
  }
  if (input.claims.hd) {
    payload.hd = input.claims.hd;
  }

  return await new SignJWT(payload)
    .setProtectedHeader({ alg: "EdDSA", kid: publicJwk.kid as string, typ: "JWT" })
    .setIssuer(input.issuer)
    .setAudience(aud)
    .setSubject(input.claims.sub)
    .setJti(randomUUID())
    .setIssuedAt()
    .setExpirationTime(input.expiresIn ?? "90s")
    .sign(key);
};

export const verifyRelayJwtWithJwks = async (input: {
  token: string;
  jwks: { keys: JWK[] };
  issuer: string;
  audience: string;
}) => {
  const jwks = createLocalJWKSet(input.jwks);
  return await jwtVerify(input.token, jwks, {
    issuer: input.issuer,
    audience: input.audience,
    algorithms: ["EdDSA"],
  });
};

/** Test helper */
export const resetRelayKeyCache = () => {
  privateKeyCache = null;
  publicJwkCache = null;
  kidCache = null;
};
