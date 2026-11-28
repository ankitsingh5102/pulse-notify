import type { Redis } from "ioredis";
import { Types } from "mongoose";
import { Notification } from "../models/Notification.js";
import { unreadKey } from "../lib/redis.js";

const UNREAD_TTL_SEC = 60;

/** Unread count, cached in Redis and invalidated whenever it changes. */
export async function unreadCount(redis: Redis, userId: string): Promise<number> {
  const cached = await redis.get(unreadKey(userId));
  if (cached !== null) return Number(cached);
  const count = await Notification.countDocuments({ recipient: new Types.ObjectId(userId), read: false });
  await redis.set(unreadKey(userId), count, "EX", UNREAD_TTL_SEC);
  return count;
}

export interface Page<T> { items: T[]; nextCursor: string | null }

/** Cursor pagination on (createdAt, _id) so pages stay stable while new items arrive. */
export function encodeCursor(d: { createdAt: Date; _id: Types.ObjectId }) {
  return Buffer.from(`${d.createdAt.toISOString()}|${d._id}`).toString("base64url");
}

export function decodeCursor(cursor: string) {
  const [iso, id] = Buffer.from(cursor, "base64url").toString().split("|");
  if (!iso || !id || !Types.ObjectId.isValid(id)) throw new Error("Invalid cursor");
  return { createdAt: new Date(iso), _id: new Types.ObjectId(id) };
}

export function cursorFilter(cursor?: string) {
  if (!cursor) return {};
  const c = decodeCursor(cursor);
  return { $or: [{ createdAt: { $lt: c.createdAt } }, { createdAt: c.createdAt, _id: { $lt: c._id } }] };
}

export async function listNotifications(userId: string, limit: number, cursor?: string) {
  const items = await Notification.find({ recipient: new Types.ObjectId(userId), ...cursorFilter(cursor) })
    .sort({ createdAt: -1, _id: -1 })
    .limit(limit + 1)
    .populate("actors", "username displayName")
    .lean();
  const hasMore = items.length > limit;
  const page = items.slice(0, limit);
  return { items: page, nextCursor: hasMore ? encodeCursor(page[page.length - 1] as never) : null };
}
