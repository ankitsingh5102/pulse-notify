import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import type { Redis } from "ioredis";
import mongoose, { Types } from "mongoose";
import { z } from "zod";
import { requireAuth } from "./middleware/auth.js";
import { rateLimit } from "./middleware/rateLimit.js";
import { Activity, VERBS } from "./models/Activity.js";
import { Follow } from "./models/Follow.js";
import { Notification } from "./models/Notification.js";
import { User } from "./models/User.js";
import { checkPassword, hashPassword, signToken } from "./services/auth.js";
import { cursorFilter, encodeCursor, listNotifications, unreadCount } from "./services/notifications.js";
import { unreadKey } from "./lib/redis.js";

export interface AppDeps {
  redis: Redis;
  jwtSecret: string;
  rateLimitPerMin: number;
  /** Hand an activity to the fan-out pipeline (BullMQ in prod, inline in tests). */
  enqueue: (activityId: string) => Promise<void>;
}

const Credentials = z.object({
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9_]{3,30}$/, "3-30 chars: a-z, 0-9, _"),
  password: z.string().min(8).max(100),
});
const Register = Credentials.extend({ displayName: z.string().trim().min(1).max(60) });
const NewActivity = z
  .object({
    verb: z.enum(VERBS).exclude(["follow"]),
    targetId: z.string().trim().min(1).max(100),
    targetOwner: z.string().refine(Types.ObjectId.isValid, "Invalid user id"),
    text: z.string().max(500).optional(),
    mentions: z.array(z.string().refine(Types.ObjectId.isValid)).max(20).optional(),
  })
  .refine((a) => a.verb !== "mention" || (a.mentions?.length ?? 0) > 0, "mention requires mentions[]");
const PageQuery = z.object({ limit: z.coerce.number().int().min(1).max(50).default(20), cursor: z.string().optional() });
const objectId = z.string().refine(Types.ObjectId.isValid, "Invalid id");

export function createApp(deps: AppDeps) {
  const app = express();
  const auth = requireAuth(deps.jwtSecret);
  const limit = rateLimit(deps.redis, deps.rateLimitPerMin);
  app.use(cors());
  app.use(express.json({ limit: "100kb" }));

  app.get("/health", async (_req, res) => {
    const mongoOk = mongoose.connection.readyState === 1;
    const redisOk = (await deps.redis.ping().catch(() => "")) === "PONG";
    res.status(mongoOk && redisOk ? 200 : 503).json({ mongo: mongoOk, redis: redisOk });
  });

  // ---- auth ----
  app.post("/auth/register", async (req, res) => {
    const body = Register.parse(req.body);
    if (await User.exists({ username: body.username })) return res.status(409).json({ error: "Username taken" });
    const user = await User.create({ ...body, passwordHash: await hashPassword(body.password) });
    const token = signToken({ sub: String(user._id), username: user.username }, deps.jwtSecret);
    res.status(201).json({ token, user: { id: user._id, username: user.username, displayName: user.displayName } });
  });

  app.post("/auth/login", async (req, res) => {
    const body = Credentials.parse(req.body);
    const user = await User.findOne({ username: body.username }).select("+passwordHash");
    if (!user || !(await checkPassword(body.password, user.passwordHash))) {
      return res.status(401).json({ error: "Invalid username or password" });
    }
    const token = signToken({ sub: String(user._id), username: user.username }, deps.jwtSecret);
    res.json({ token, user: { id: user._id, username: user.username, displayName: user.displayName } });
  });

  // ---- users & follows ----
  app.get("/users", auth, async (req, res) => {
    const users = await User.find({ _id: { $ne: req.userId } }).select("username displayName").limit(100).lean();
    const following = new Set(
      (await Follow.find({ follower: req.userId }).select("followee").lean()).map((f) => String(f.followee)),
    );
    res.json(users.map((u) => ({ id: u._id, username: u.username, displayName: u.displayName, following: following.has(String(u._id)) })));
  });

  app.post("/users/:id/follow", auth, limit, async (req, res) => {
    const followee = objectId.parse(req.params.id);
    if (followee === req.userId) return res.status(400).json({ error: "You can't follow yourself" });
    if (!(await User.exists({ _id: followee }))) return res.status(404).json({ error: "User not found" });
    const result = await Follow.updateOne({ follower: req.userId, followee }, { $setOnInsert: {} }, { upsert: true });
    if (result.upsertedCount === 1) {
      const activity = await Activity.create({ actor: req.userId, verb: "follow", targetId: followee, targetOwner: followee });
      await deps.enqueue(String(activity._id));
    }
    res.status(204).end();
  });

  app.delete("/users/:id/follow", auth, limit, async (req, res) => {
    await Follow.deleteOne({ follower: req.userId, followee: objectId.parse(req.params.id) });
    res.status(204).end();
  });

  // ---- activities & feed ----
  app.post("/activities", auth, limit, async (req, res) => {
    const body = NewActivity.parse(req.body);
    const activity = await Activity.create({ ...body, actor: req.userId });
    await deps.enqueue(String(activity._id));
    res.status(202).json({ id: activity._id, queued: true });
  });

  /** Fan-out on read: recent activity from the people you follow. */
  app.get("/feed", auth, async (req, res) => {
    const { limit: n, cursor } = PageQuery.parse(req.query);
    const followees = (await Follow.find({ follower: req.userId }).select("followee").lean()).map((f) => f.followee);
    const items = await Activity.find({ actor: { $in: followees }, ...cursorFilter(cursor) })
      .sort({ createdAt: -1, _id: -1 })
      .limit(n + 1)
      .populate("actor", "username displayName")
      .lean();
    const page = items.slice(0, n);
    res.json({ items: page, nextCursor: items.length > n ? encodeCursor(page[page.length - 1] as never) : null });
  });

  // ---- notifications ----
  app.get("/notifications", auth, async (req, res) => {
    const { limit: n, cursor } = PageQuery.parse(req.query);
    res.json(await listNotifications(req.userId!, n, cursor));
  });

  app.get("/notifications/unread-count", auth, async (req, res) => {
    res.json({ count: await unreadCount(deps.redis, req.userId!) });
  });

  app.post("/notifications/:id/read", auth, async (req, res) => {
    const r = await Notification.updateOne({ _id: objectId.parse(req.params.id), recipient: req.userId }, { read: true });
    if (r.matchedCount === 0) return res.status(404).json({ error: "Not found" });
    await deps.redis.del(unreadKey(req.userId!));
    res.status(204).end();
  });

  app.post("/notifications/read-all", auth, async (req, res) => {
    const r = await Notification.updateMany({ recipient: req.userId, read: false }, { read: true });
    await deps.redis.del(unreadKey(req.userId!));
    res.json({ updated: r.modifiedCount });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof z.ZodError) return res.status(400).json({ error: "Invalid request", details: err.issues });
    if (err instanceof Error && err.message === "Invalid cursor") return res.status(400).json({ error: err.message });
    console.error(err);
    res.status(500).json({ error: "Internal error" });
  });

  return app;
}
