import type { Server as HttpServer } from "node:http";
import { createAdapter } from "@socket.io/redis-adapter";
import type { Redis } from "ioredis";
import { Server } from "socket.io";
import { Notification } from "./models/Notification.js";
import { NOTIFY_CHANNEL } from "./lib/redis.js";
import { verifyToken } from "./services/auth.js";
import { unreadCount } from "./services/notifications.js";

/**
 * Socket.IO with the Redis adapter, so you can run many API instances behind a
 * load balancer. Each user joins room `user:<id>`. Workers publish on a Redis
 * channel; whichever instance receives it emits to the room, and the adapter
 * routes the event to the instance holding that user's socket.
 */
export function attachRealtime(http: HttpServer, redis: Redis, jwtSecret: string) {
  const pub = redis.duplicate();
  const sub = redis.duplicate();
  const io = new Server(http, { cors: { origin: "*" } });
  io.adapter(createAdapter(pub, sub));

  io.use((socket, next) => {
    try {
      const { sub: userId } = verifyToken(String(socket.handshake.auth?.token ?? ""), jwtSecret);
      socket.data.userId = userId;
      next();
    } catch {
      next(new Error("Unauthorized"));
    }
  });

  io.on("connection", async (socket) => {
    const userId: string = socket.data.userId;
    await socket.join(`user:${userId}`);
    socket.emit("unread", { count: await unreadCount(redis, userId) });
  });

  // One subscriber per instance; only the first instance to get the message needs to emit
  // (the adapter broadcasts across instances), so a Redis SET NX on the event id makes sure exactly one instance emits.
  const listener = redis.duplicate();
  listener.subscribe(NOTIFY_CHANNEL);
  listener.on("message", async (_channel, raw) => {
    const { recipient, notificationId, eventId } = JSON.parse(raw) as { recipient: string; notificationId: string; eventId: string };
    const won = await redis.set(`pulse:emit:${eventId}`, "1", "EX", 30, "NX");
    if (!won) return;
    const notification = await Notification.findById(notificationId).populate("actors", "username displayName").lean();
    if (!notification) return;
    io.to(`user:${recipient}`).emit("notification", notification);
    io.to(`user:${recipient}`).emit("unread", { count: await unreadCount(redis, recipient) });
  });

  return {
    io,
    async close() {
      io.close();
      await Promise.all([pub.quit(), sub.quit(), listener.quit()]);
    },
  };
}
