import { Redis } from "ioredis";

/** BullMQ requires maxRetriesPerRequest: null on its connections. */
export function createRedis(url: string) {
  return new Redis(url, { maxRetriesPerRequest: null });
}

export const NOTIFY_CHANNEL = "pulse:notifications";
export const unreadKey = (userId: string) => `pulse:unread:${userId}`;
