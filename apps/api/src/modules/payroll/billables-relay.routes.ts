import { createHash, hkdfSync, randomBytes } from "node:crypto";
import express, { Router } from "express";
import { EncryptJWT, jwtDecrypt } from "jose";
import { z } from "zod";
import { badRequest } from "../../lib/errors.js";
import { createRateLimiter } from "../../lib/rate-limit.js";
import { BillablesClient } from "./billables-client.js";
import { nonce, partnerEntity, returnPath, webOrigin } from "./billables-handoff.js";

const start = z.object({
  organizationId: z.uuid(),
  organizationName: z.string().trim().min(1).max(80),
  state: nonce,
  challenge: nonce,
});
const binding = start.extend({ origin: z.string(), providerState: nonce });
const cookie = "__Host-kaarya-billables";
const cookieOptions = { httpOnly: true, secure: true, sameSite: "lax" as const, path: "/" };

export function createBillablesRelay(secret: string) {
  const router = Router();
  const client = new BillablesClient(secret);
  const key = new Uint8Array(
    hkdfSync("sha256", secret, "kaarya-billables", "hosted-handoff-v1", 32),
  );
  async function seal(payload: Record<string, string>, audience: string, ttl: string) {
    return new EncryptJWT(payload)
      .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
      .setAudience(audience)
      .setIssuedAt()
      .setExpirationTime(ttl)
      .encrypt(key);
  }
  async function open(ticket: unknown, audience: string) {
    try {
      if (typeof ticket !== "string" || ticket.length > 4096) throw new Error();
      return (
        await jwtDecrypt(ticket, key, {
          audience,
          keyManagementAlgorithms: ["dir"],
          contentEncryptionAlgorithms: ["A256GCM"],
        })
      ).payload;
    } catch {
      throw badRequest("The Billables link expired or is invalid. Start again from Kaarya.");
    }
  }
  router.use((_req, res, next) => {
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
    next();
  });
  router.use(
    createRateLimiter({
      windowMs: 60000,
      max: 120,
      message: "Too many connection attempts. Try again shortly.",
    }),
  );
  router.get("/ready", (_req, res) => res.json({ ready: true }));
  router.post("/start", express.urlencoded({ extended: false, limit: "4kb" }), async (req, res) => {
    const input = start.parse(req.body);
    // Only a top-level browser POST binds the callback to the initiating site.
    const origin = webOrigin(req.get("Origin"));
    const providerState = randomBytes(32).toString("base64url");
    const host = new URL(origin).host;
    const name = Array.from(host + " · " + input.organizationName)
      .slice(0, 80)
      .join("");
    const authorizationUrl = await client
      .authorize(partnerEntity(origin, input.organizationId), name, providerState, input.challenge)
      .catch(() => null);
    if (!authorizationUrl) {
      const params = new URLSearchParams({ state: input.state, error: "provider_unavailable" });
      res.redirect(303, origin + returnPath + "#" + params);
      return;
    }
    res.cookie(cookie, await seal({ ...input, origin, providerState }, "browser", "10m"), {
      ...cookieOptions,
      maxAge: 600000,
    });
    res.redirect(303, authorizationUrl);
  });
  router.get("/callback", async (req, res) => {
    const session = binding.parse(await open(req.cookies?.[cookie], "browser"));
    if (req.query.state !== session.providerState)
      throw badRequest("This approval belongs to a different connection attempt.");
    const params = new URLSearchParams({ state: session.state });
    if (req.query.error === "access_denied") params.set("error", "access_denied");
    else {
      const code = nonce.parse(req.query.code);
      params.set("ticket", await seal({ ...session, code }, "redemption", "60s"));
    }
    res.clearCookie(cookie, cookieOptions);
    res.redirect(303, session.origin + returnPath + "#" + params);
  });
  router.post("/redeem", async (req, res) => {
    const session = binding
      .extend({ code: nonce })
      .parse(await open(req.body.ticket, "redemption"));
    const verifier = nonce.parse(req.body.verifier);
    if (
      createHash("sha256").update(verifier).digest("base64url") !== session.challenge ||
      req.body.state !== session.state ||
      req.body.organizationId !== session.organizationId ||
      req.body.origin !== session.origin
    ) {
      throw badRequest("This handoff belongs to a different installation or session.");
    }
    // Billables atomically consumes the single-use provider code on exchange.
    res.json(
      await client.exchange(
        partnerEntity(session.origin, session.organizationId),
        session.code,
        verifier,
      ),
    );
  });
  return router;
}
