import { Worker } from "bullmq";
import { config } from "./lib/config.js";
import { connectMongo } from "./lib/db.js";
import { createRedis } from "./lib/redis.js";
import { processActivity } from "./services/notifier.js";
import { FANOUT_QUEUE, type FanoutJob } from "./services/queue.js";

await connectMongo(config.MONGO_URL);
const redis = createRedis(config.REDIS_URL);

const worker = new Worker<FanoutJob>(
  FANOUT_QUEUE,
  async (job) => {
    const created = await processActivity(job.data.activityId, { redis, aggregationWindowMin: config.AGGREGATION_WINDOW_MIN });
    return { notifications: created.length };
  },
  { connection: createRedis(config.REDIS_URL), concurrency: 20 },
);

worker.on("failed", (job, err) => console.error(`[pulse-worker] job ${job?.id} failed: ${err.message}`));
console.log("[pulse-worker] processing fan-out jobs");

const shutdown = async () => { await worker.close(); await redis.quit(); process.exit(0); };
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
