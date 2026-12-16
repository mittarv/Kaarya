import type { Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { prisma } = vi.hoisted(() => ({
  prisma: {
    user: { findUnique: vi.fn() },
    instanceStaff: { findUnique: vi.fn() },
  },
}));

vi.mock("../lib/prisma.js", () => ({ prisma }));

import { signAuthToken } from "../lib/jwt.js";
import { requireAuth, SESSION_EXPIRED_CODE } from "./auth.js";

const mockRes = () => {
  const res = {
    statusCode: 200,
    body: null as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res as Response & { statusCode: number; body: unknown };
};

const run = async (token?: string) => {
  const req = { headers: token ? { authorization: `Bearer ${token}` } : {} } as Request;
  const res = mockRes();
  const next = vi.fn();
  await requireAuth(req, res, next);
  return { res, next };
};

const token = (tokenVersion = 1) =>
  signAuthToken({ sub: "u1", email: "u1@example.test", isPlatformSuperadmin: false, tokenVersion });

describe("requireAuth expired sessions", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("marks an invalid token as an expired session", async () => {
    const { res, next } = await run("not-a-jwt");
    expect(res.statusCode).toBe(401);
    expect(res.body).toMatchObject({ code: SESSION_EXPIRED_CODE });
    expect(next).not.toHaveBeenCalled();
  });

  it("marks a revoked session (token version changed) as expired", async () => {
    prisma.user.findUnique.mockResolvedValue({ id: "u1", tokenVersion: 2 });
    const { res } = await run(token(1));
    expect(res.statusCode).toBe(401);
    expect(res.body).toMatchObject({ code: SESSION_EXPIRED_CODE });
  });

  it("marks a deleted account as expired", async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    const { res } = await run(token());
    expect(res.body).toMatchObject({ code: SESSION_EXPIRED_CODE, message: "Account not found." });
  });

  it("does not mark a missing token, so a signed-out page is left alone", async () => {
    const { res } = await run();
    expect(res.statusCode).toBe(401);
    expect(res.body).not.toMatchObject({ code: SESSION_EXPIRED_CODE });
  });

  it("lets a database error reach the error handler instead of signing the user out", async () => {
    prisma.user.findUnique.mockRejectedValue(new Error("db down"));
    await expect(run(token())).rejects.toThrow("db down");
  });

  it("passes a valid session through", async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: "u1",
      email: "u1@example.test",
      firstName: "U",
      lastName: "One",
      tokenVersion: 1,
      isPlatformSuperadmin: false,
      colorScheme: null,
    });
    const { res, next } = await run(token());
    expect(next).toHaveBeenCalledOnce();
    expect(res.statusCode).toBe(200);
  });
});
