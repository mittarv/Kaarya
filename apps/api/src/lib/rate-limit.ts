import type { NextFunction, Request, Response } from "express";

type RateLimitOptions = {
  windowMs: number;
  max: number;
  message: string;
  code?: string;
};

export const createRateLimiter = ({
  windowMs,
  max,
  message,
  code = "rate_limited",
}: RateLimitOptions) => {
  const hits = new Map<string, number[]>();

  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const key = req.ip || req.socket.remoteAddress || "unknown";
    const recent = (hits.get(key) || []).filter((stamp) => stamp > now - windowMs);
    if (recent.length >= max) {
      res.status(429).json({ success: false, code, message });
      return;
    }
    recent.push(now);
    hits.set(key, recent);
    next();
  };
};
