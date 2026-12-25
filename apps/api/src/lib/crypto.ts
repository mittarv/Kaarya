import crypto from "node:crypto";
import { env } from "../config/env.js";

export const createInviteToken = () => crypto.randomBytes(32).toString("hex");

export const hashInviteToken = (token: string) =>
  crypto.createHash("sha256").update(token).digest("hex");

export const slugify = (value: string) =>
  value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);

const secretKey = () => crypto.createHash("sha256").update(env.jwtSecret).digest();

export const encryptSecret = (plain: string) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", secretKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString("hex")}.${tag.toString("hex")}.${encrypted.toString("hex")}`;
};

export const decryptSecret = (value: string) => {
  if (!value.startsWith("v1.")) {
    return value;
  }
  const [, ivHex, tagHex, dataHex] = value.split(".");
  if (!ivHex || !tagHex || !dataHex) {
    throw new Error("Invalid secret payload.");
  }
  const decipher = crypto.createDecipheriv("aes-256-gcm", secretKey(), Buffer.from(ivHex, "hex"));
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  return Buffer.concat([decipher.update(Buffer.from(dataHex, "hex")), decipher.final()]).toString(
    "utf8",
  );
};

export const organizationGoogleRedirectUri = () =>
  `${env.appUrl.replace(/\/$/, "")}/login/google/callback`;

/** Org Admin own-OAuth finishes on the same door as the shared relay. */
export const instanceGoogleRedirectUri = () =>
  `${env.SUPERADMIN_APP_URL.replace(/\/$/, "")}/auth/complete`;

export const googleRedirectUri = (
  audience: "org" | "instance" = "org",
  source?: "web" | "superadmin",
) => {
  if (source === "web") {
    return organizationGoogleRedirectUri();
  }
  if (source === "superadmin") {
    return instanceGoogleRedirectUri();
  }
  return audience === "instance" ? instanceGoogleRedirectUri() : organizationGoogleRedirectUri();
};

type GoogleState = {
  audience: "org" | "instance";
  orgId?: string;
  inviteToken?: string;
  source?: "superadmin" | "web";
  /** Makes every sign-in attempt distinct, so a relay completion can accept each one once. */
  nonce: string;
  exp: number;
};

export const signGoogleState = (
  payload: Omit<GoogleState, "exp" | "nonce"> & { nonce?: string },
) => {
  const body: GoogleState = {
    ...payload,
    nonce: payload.nonce ?? crypto.randomUUID(),
    exp: Date.now() + 10 * 60 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(body)).toString("base64url");
  const mac = crypto.createHmac("sha256", env.jwtSecret).update(encoded).digest("base64url");
  return `${encoded}.${mac}`;
};

export const readGoogleState = (state: string): GoogleState | null => {
  const [encoded, mac] = state.split(".");
  if (!encoded || !mac) {
    return null;
  }
  const expected = crypto.createHmac("sha256", env.jwtSecret).update(encoded).digest("base64url");
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as GoogleState;
    if (parsed.exp < Date.now()) {
      return null;
    }
    if (parsed.audience === "instance") {
      return { ...parsed, audience: "instance" };
    }
    if (!parsed.orgId) {
      return null;
    }
    return { ...parsed, audience: "org" };
  } catch {
    return null;
  }
};
