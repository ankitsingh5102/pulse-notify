import { Types } from "mongoose";
import { describe, expect, it } from "vitest";
import { aggregationKeyFor, recipientsFor } from "../src/services/notifier.js";
import { decodeCursor, encodeCursor } from "../src/services/notifications.js";

const a = new Types.ObjectId(), b = new Types.ObjectId(), c = new Types.ObjectId();

describe("recipientsFor", () => {
  it("notifies the target owner for likes and comments", () => {
    expect(recipientsFor({ actor: a, verb: "like", targetOwner: b, mentions: [] })).toEqual([String(b)]);
  });
  it("never notifies the actor about their own action", () => {
    expect(recipientsFor({ actor: a, verb: "comment", targetOwner: a, mentions: [] })).toEqual([]);
  });
  it("notifies each mentioned user once", () => {
    expect(recipientsFor({ actor: a, verb: "mention", targetOwner: b, mentions: [b, c, b, a] }).sort()).toEqual([String(b), String(c)].sort());
  });
});

describe("aggregationKeyFor", () => {
  it("groups likes per target and follows per user, not comments", () => {
    expect(aggregationKeyFor({ verb: "like", targetId: "post-1" })).toBe("like:post-1");
    expect(aggregationKeyFor({ verb: "follow", targetId: "x" })).toBe("follow");
    expect(aggregationKeyFor({ verb: "comment", targetId: "post-1" })).toBeUndefined();
  });
});

describe("cursor", () => {
  it("round-trips", () => {
    const d = { createdAt: new Date("2026-01-01T00:00:00Z"), _id: new Types.ObjectId() };
    const back = decodeCursor(encodeCursor(d));
    expect(back.createdAt.toISOString()).toBe(d.createdAt.toISOString());
    expect(String(back._id)).toBe(String(d._id));
  });
  it("rejects garbage", () => expect(() => decodeCursor("nope")).toThrow("Invalid cursor"));
});
