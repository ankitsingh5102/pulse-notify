import { randomUUID } from "node:crypto";
import type { Redis } from "ioredis";
import { Types } from "mongoose";
import { Activity, type ActivityDoc } from "../models/Activity.js";
import { Notification } from "../models/Notification.js";
import { NOTIFY_CHANNEL, unreadKey } from "../lib/redis.js";

const MAX_ACTORS = 10;

export interface NotifierDeps {
  redis: Redis;
  aggregationWindowMin: number;
}

/** Who should hear about this activity (never the actor themselves). */
type Id = { toString(): string };
export interface ActivityLike { actor: Id; verb: string; targetOwner: Id; mentions?: Id[] | null; targetId?: string }

export function recipientsFor(a: ActivityLike): string[] {
  const actor = String(a.actor);
  const ids = a.verb === "mention" ? (a.mentions ?? []).map(String) : [String(a.targetOwner)];
  return [...new Set(ids)].filter((id) => id !== actor);
}

/** Likes and follows are grouped ("Priya and 3 others liked your post"); comments and mentions are not. */
export function aggregationKeyFor(a: { verb: string; targetId: string }): string | undefined {
  if (a.verb === "like") return `like:${a.targetId}`;
  if (a.verb === "follow") return "follow";
  return undefined;
}

/**
 * Turn one activity into notifications, merge where possible, invalidate cached
 * unread counts and publish over Redis so every API instance can push via Socket.IO.
 * Idempotent per (activity, recipient) for aggregated verbs thanks to $addToSet.
 */
export async function processActivity(activityId: string, deps: NotifierDeps) {
  const activity = await Activity.findById(activityId).lean<ActivityDoc>();
  if (!activity) return [];

  const key = aggregationKeyFor(activity);
  const since = new Date(Date.now() - deps.aggregationWindowMin * 60_000);
  const results = [];

  for (const recipient of recipientsFor(activity)) {
    const recipientId = new Types.ObjectId(recipient);
    let doc = null;

    if (key) {
      // Merge into a recent unread notification with the same key, if one exists.
      doc = await Notification.findOneAndUpdate(
        { recipient: recipientId, aggregationKey: key, read: false, updatedAt: { $gte: since }, actors: { $ne: activity.actor } },
        { $push: { actors: { $each: [activity.actor], $position: 0, $slice: MAX_ACTORS } }, $inc: { actorCount: 1 } },
        { new: true },
      );
      // Same actor repeating (e.g. like → unlike → like) inside the window: no new notification.
      if (!doc) {
        const dup = await Notification.exists({
          recipient: recipientId, aggregationKey: key, read: false, updatedAt: { $gte: since }, actors: activity.actor,
        });
        if (dup) continue;
      }
    }

    doc ??= await Notification.create({
      recipient: recipientId,
      verb: activity.verb,
      targetId: activity.targetId,
      actors: [activity.actor],
      actorCount: 1,
      text: activity.text,
      aggregationKey: key,
    });

    await deps.redis.del(unreadKey(recipient));
    await deps.redis.publish(NOTIFY_CHANNEL, JSON.stringify({ recipient, notificationId: String(doc._id), eventId: randomUUID() }));
    results.push(doc);
  }
  return results;
}
