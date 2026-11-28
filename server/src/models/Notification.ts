import { Schema, model, type InferSchemaType, type Types } from "mongoose";
import { VERBS } from "./Activity.js";

const NotificationSchema = new Schema(
  {
    recipient: { type: Schema.Types.ObjectId, ref: "User", required: true },
    verb: { type: String, enum: VERBS, required: true },
    targetId: { type: String, required: true },
    // Latest actors first; capped so a viral post doesn't grow one document forever.
    actors: [{ type: Schema.Types.ObjectId, ref: "User" }],
    actorCount: { type: Number, default: 1 },
    text: { type: String },
    // Same key + unread + inside the window => merge instead of creating a new notification.
    aggregationKey: { type: String },
    read: { type: Boolean, default: false },
  },
  { timestamps: true },
);
NotificationSchema.index({ recipient: 1, createdAt: -1, _id: -1 });
NotificationSchema.index({ recipient: 1, read: 1 });
NotificationSchema.index({ recipient: 1, aggregationKey: 1, read: 1, updatedAt: -1 });

export type NotificationDoc = InferSchemaType<typeof NotificationSchema> & { _id: Types.ObjectId };
export const Notification = model("Notification", NotificationSchema);
