import { createServer } from "node:http";
import { createApp } from "./app.js";
import { config } from "./lib/config.js";
import { connectMongo } from "./lib/db.js";
import { createRedis } from "./lib/redis.js";
import { attachRealtime } from "./realtime.js";
import { createFanoutQueue } from "./services/queue.js";

await connectMongo(config.MONGO_URL);
const redis = createRedis(config.REDIS_URL);
const queue = createFanoutQueue(redis);

const app = createApp({
  redis,
  jwtSecret: config.JWT_SECRET,
  rateLimitPerMin: config.RATE_LIMIT_PER_MIN,
  enqueue: async (activityId) => { await queue.add("fanout", { activityId }); },
});

const http = createServer(app);
attachRealtime(http, redis, config.JWT_SECRET);
http.listen(config.PORT, () => console.log(`[pulse] API + WebSocket on http://localhost:${config.PORT}`));
