import mongoose from "mongoose";
import { createApp } from "../src/app.js";
import { connectMongo } from "../src/lib/db.js";
import { createRedis } from "../src/lib/redis.js";
import { processActivity } from "../src/services/notifier.js";

export const MONGO_URL = (process.env.MONGO_URL ?? "mongodb://localhost:27017/pulse").replace(/\/[^/]*$/, "/pulse_test");
export const REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:6379";
export const JWT_SECRET = "test-secret-123";

export async function setup(opts: { rateLimitPerMin?: number } = {}) {
  if (mongoose.connection.readyState !== 1) await connectMongo(MONGO_URL);
  await mongoose.connection.db!.dropDatabase();
  await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
  const redis = createRedis(REDIS_URL);
  const keys = await redis.keys("pulse:*");
  if (keys.length) await redis.del(...keys);
  const enqueued: string[] = [];
  const app = createApp({
    redis,
    jwtSecret: JWT_SECRET,
    rateLimitPerMin: opts.rateLimitPerMin ?? 1000,
    // Process inline so tests are deterministic; the BullMQ path is covered in realtime.test.ts.
    enqueue: async (id) => {
      enqueued.push(id);
      await processActivity(id, { redis, aggregationWindowMin: 60 });
    },
  });
  return { app, redis, enqueued };
}

export async function teardown(redis: { quit(): Promise<unknown> }) {
  await redis.quit();
  await mongoose.disconnect();
}
