import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";

export interface TokenPayload { sub: string; username: string }

export const hashPassword = (pw: string) => bcrypt.hash(pw, 10);
export const checkPassword = (pw: string, hash: string) => bcrypt.compare(pw, hash);

export function signToken(payload: TokenPayload, secret: string) {
  return jwt.sign(payload, secret, { expiresIn: "7d" });
}

export function verifyToken(token: string, secret: string): TokenPayload {
  const decoded = jwt.verify(token, secret);
  if (typeof decoded !== "object" || typeof decoded.sub !== "string") throw new Error("Invalid token");
  return { sub: decoded.sub, username: String(decoded.username) };
}
