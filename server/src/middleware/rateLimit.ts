import type { NextFunction, Request, Response } from "express";
import type { Redis } from "ioredis";

/**
 * Fixed-window rate limiter in Redis (INCR + EXPIRE in one MULTI).
 * Keyed by user when authenticated, otherwise by IP. Shared across all API instances.
 */
export function rateLimit(redis: Redis, limitPerMin: number, name = "write") {
  return async (req: Request, res: Response, next: NextFunction) => {
    const who = req.userId ?? req.ip ?? "anon";
    const window = Math.floor(Date.now() / 60_000);
    const key = `pulse:rl:${name}:${who}:${window}`;
    const [[, count]] = (await redis.multi().incr(key).expire(key, 61).exec()) as [[null, number]];
    res.setHeader("X-RateLimit-Limit", limitPerMin);
    res.setHeader("X-RateLimit-Remaining", Math.max(0, limitPerMin - count));
    if (count > limitPerMin) return res.status(429).json({ error: "Too many requests" });
    next();
  };
}
