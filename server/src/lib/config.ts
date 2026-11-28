import { existsSync } from "node:fs";
import { resolve } from "node:path";
import dotenv from "dotenv";
import { z } from "zod";

for (const p of [resolve(process.cwd(), "../.env"), resolve(process.cwd(), ".env")]) {
  if (existsSync(p)) dotenv.config({ path: p });
}

const Schema = z.object({
  PORT: z.coerce.number().default(4100),
  MONGO_URL: z.string().default("mongodb://localhost:27017/pulse"),
  REDIS_URL: z.string().default("redis://localhost:6379"),
  JWT_SECRET: z.string().min(8).default("change-me-dev-only"),
  RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().default(120),
  AGGREGATION_WINDOW_MIN: z.coerce.number().int().positive().default(60),
});

export type Config = z.infer<typeof Schema>;
export const config: Config = Schema.parse(process.env);
