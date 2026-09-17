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

export const organizationGoogleRedirectUri = () => {
  const base = env.googleOauthPublicUrl || env.appUrl.replace(/\/$/, "");
  return `${base}/login/google/callback`;
};

export const instanceGoogleRedirectUri = () => {
  const base = env.googleOauthPublicUrl || env.SUPERADMIN_APP_URL.replace(/\/$/, "");
  // When using a central public host, superadmin callback lives under /superadmin.
  if (env.googleOauthPublicUrl) {
    return `${base}/superadmin/login/google/callback`;
  }
  return `${base}/login/google/callback`;
};

export const googleRedirectUri = (audience: "org" | "instance" = "org") =>
  audience === "instance" ? instanceGoogleRedirectUri() : organizationGoogleRedirectUri();

type GoogleState = {
  audience: "org" | "instance";
  orgId?: string;
  inviteToken?: string;
  exp: number;
};

export const signGoogleState = (payload: Omit<GoogleState, "exp">) => {
  const body: GoogleState = { ...payload, exp: Date.now() + 10 * 60 * 1000 };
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
