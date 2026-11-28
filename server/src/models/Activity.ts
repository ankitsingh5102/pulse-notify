import { Schema, model, type InferSchemaType, type Types } from "mongoose";

export const VERBS = ["like", "comment", "follow", "mention"] as const;
export type Verb = (typeof VERBS)[number];

/** Something a user did. The worker turns activities into notifications. */
const ActivitySchema = new Schema(
  {
    actor: { type: Schema.Types.ObjectId, ref: "User", required: true },
    verb: { type: String, enum: VERBS, required: true },
    // What was acted on, e.g. a post id. For "follow" the target is the followed user.
    targetId: { type: String, required: true },
    targetOwner: { type: Schema.Types.ObjectId, ref: "User", required: true },
    text: { type: String, maxlength: 500 },
    mentions: [{ type: Schema.Types.ObjectId, ref: "User" }],
  },
  { timestamps: true },
);
ActivitySchema.index({ actor: 1, createdAt: -1 });

export type ActivityDoc = InferSchemaType<typeof ActivitySchema> & { _id: Types.ObjectId };
export const Activity = model("Activity", ActivitySchema);
