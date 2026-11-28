import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Worker } from "bullmq";
import { io as connect, type Socket } from "socket.io-client";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createRedis } from "../src/lib/redis.js";
import { attachRealtime } from "../src/realtime.js";
import { processActivity } from "../src/services/notifier.js";
import { createFanoutQueue, FANOUT_QUEUE } from "../src/services/queue.js";
import { JWT_SECRET, REDIS_URL, setup } from "./helpers.js";
import mongoose from "mongoose";

/** End-to-end: HTTP -> MongoDB -> BullMQ -> worker -> Redis pub/sub -> Socket.IO client. */
describe("real-time pipeline", () => {
  let http: Server, url: string, socket: Socket | undefined;
  let cleanup: () => Promise<void>;
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    const base = await setup();
    await base.redis.quit();
    const redis = createRedis(REDIS_URL);
    const queue = createFanoutQueue(redis);
    await queue.obliterate({ force: true });
    const worker = new Worker(FANOUT_QUEUE, (job) => processActivity(job.data.activityId, { redis, aggregationWindowMin: 60 }), {
      connection: createRedis(REDIS_URL),
    });
    app = createApp({ redis, jwtSecret: JWT_SECRET, rateLimitPerMin: 1000, enqueue: async (activityId) => { await queue.add("fanout", { activityId }); } });
    http = createServer(app);
    const rt = attachRealtime(http, redis, JWT_SECRET);
    await new Promise<void>((r) => http.listen(0, r));
    url = `http://localhost:${(http.address() as AddressInfo).port}`;
    cleanup = async () => {
      socket?.disconnect();
      await worker.close();
      await queue.close();
      await rt.close();
      await new Promise((r) => http.close(r));
      await redis.quit();
      await mongoose.disconnect();
    };
  });
  afterAll(() => cleanup());

  it("rejects sockets without a valid token", async () => {
    const s = connect(url, { auth: { token: "bad" }, transports: ["websocket"] });
    const err = await new Promise<Error>((r) => s.on("connect_error", r));
    expect(err.message).toBe("Unauthorized");
    s.disconnect();
  });

  it("pushes a notification to the recipient's socket", async () => {
    const reg = (u: string) => request(app).post("/auth/register").send({ username: u, displayName: u, password: "password123" });
    const owner = (await reg("rt_owner")).body;
    const fan = (await reg("rt_fan")).body;

    socket = connect(url, { auth: { token: owner.token }, transports: ["websocket"] });
    const initial = await new Promise<{ count: number }>((r) => socket!.once("unread", r));
    expect(initial.count).toBe(0);

    const received = new Promise<{ verb: string; text: string; actors: { username: string }[] }>((r) => socket!.once("notification", r));
    const unread = new Promise<{ count: number }>((r) => socket!.once("unread", r));
    await request(app).post("/activities").set("Authorization", `Bearer ${fan.token}`)
      .send({ verb: "comment", targetId: "post-9", targetOwner: owner.user.id, text: "Nice work!" });

    const n = await received;
    expect(n).toMatchObject({ verb: "comment", text: "Nice work!" });
    expect(n.actors[0].username).toBe("rt_fan");
    expect((await unread).count).toBe(1);
  });
});
