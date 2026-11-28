import type { NextFunction, Request, Response } from "express";
import { verifyToken } from "../services/auth.js";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request { userId?: string; username?: string }
  }
}

export function requireAuth(secret: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    const header = req.headers.authorization ?? "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";
    try {
      const payload = verifyToken(token, secret);
      req.userId = payload.sub;
      req.username = payload.username;
      next();
    } catch {
      res.status(401).json({ error: "Unauthorized" });
    }
  };
}
