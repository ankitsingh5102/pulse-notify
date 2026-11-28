import { Queue } from "bullmq";
import type { Redis } from "ioredis";

export const FANOUT_QUEUE = "pulse-fanout";
export interface FanoutJob { activityId: string }

export function createFanoutQueue(connection: Redis) {
  return new Queue<FanoutJob>(FANOUT_QUEUE, {
    connection,
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: "exponential", delay: 500 },
      removeOnComplete: 1000,
      removeOnFail: 5000,
    },
  });
}
