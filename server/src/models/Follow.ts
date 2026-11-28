import { Schema, model } from "mongoose";

const FollowSchema = new Schema(
  {
    follower: { type: Schema.Types.ObjectId, ref: "User", required: true },
    followee: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true },
);
FollowSchema.index({ follower: 1, followee: 1 }, { unique: true });
FollowSchema.index({ followee: 1 });

export const Follow = model("Follow", FollowSchema);
