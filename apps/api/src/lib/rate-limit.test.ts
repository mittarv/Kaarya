import type { NextFunction, Request, Response } from "express";
import { describe, expect, it } from "vitest";
import { createRateLimiter } from "../lib/rate-limit.js";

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
  return res as typeof res & Response;
};

describe("createRateLimiter", () => {
  it("allows requests under the limit and blocks extras", () => {
    const limiter = createRateLimiter({
      windowMs: 60_000,
      max: 2,
      message: "Too many attempts. Please try again in a few minutes.",
    });
    const req = { ip: "127.0.0.1" } as Request;
    const nextCalls = { count: 0 };
    const next: NextFunction = () => {
      nextCalls.count += 1;
    };

    limiter(req, mockRes(), next);
    limiter(req, mockRes(), next);
    expect(nextCalls.count).toBe(2);

    const blocked = mockRes();
    limiter(req, blocked, next);
    expect(nextCalls.count).toBe(2);
    expect(blocked.statusCode).toBe(429);
    expect(blocked.body).toMatchObject({
      code: "rate_limited",
      message: "Too many attempts. Please try again in a few minutes.",
    });
  });
});
