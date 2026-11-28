import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { setup, teardown } from "./helpers.js";

type Ctx = Awaited<ReturnType<typeof setup>>;
let ctx: Ctx;
beforeEach(async () => {
  if (ctx) await ctx.redis.quit();
  ctx = await setup({ rateLimitPerMin: 1000 });
});
afterAll(() => teardown(ctx.redis));

async function user(username: string) {
  const res = await request(ctx.app).post("/auth/register").send({ username, displayName: username, password: "password123" });
  expect(res.status).toBe(201);
  return { id: String(res.body.user.id), auth: `Bearer ${res.body.token}` };
}

describe("auth", () => {
  it("registers, rejects duplicates and bad input, and logs in", async () => {
    await user("priya");
    expect((await request(ctx.app).post("/auth/register").send({ username: "priya", displayName: "P", password: "password123" })).status).toBe(409);
    expect((await request(ctx.app).post("/auth/register").send({ username: "x", displayName: "", password: "1" })).status).toBe(400);
    expect((await request(ctx.app).post("/auth/login").send({ username: "priya", password: "wrongpass1" })).status).toBe(401);
    const ok = await request(ctx.app).post("/auth/login").send({ username: "PRIYA", password: "password123" });
    expect(ok.status).toBe(200);
    expect(ok.body.token).toBeTruthy();
  });

  it("protects endpoints", async () => {
    expect((await request(ctx.app).get("/notifications")).status).toBe(401);
  });
});

describe("notifications", () => {
  it("aggregates likes on the same post into one notification", async () => {
    const owner = await user("owner");
    const likers = await Promise.all(["l_one", "l_two", "l_three"].map(user));
    for (const l of likers) {
      const r = await request(ctx.app).post("/activities").set("Authorization", l.auth).send({ verb: "like", targetId: "post-1", targetOwner: owner.id });
      expect(r.status).toBe(202);
    }
    // the same liker again must not inflate the count
    await request(ctx.app).post("/activities").set("Authorization", likers[0].auth).send({ verb: "like", targetId: "post-1", targetOwner: owner.id });

    const list = await request(ctx.app).get("/notifications").set("Authorization", owner.auth);
    expect(list.body.items).toHaveLength(1);
    expect(list.body.items[0].actorCount).toBe(3);
    expect(list.body.items[0].actors[0].username).toBe("l_three"); // newest first
  });

  it("does not aggregate comments and never notifies yourself", async () => {
    const owner = await user("owner");
    const fan = await user("fan");
    for (const text of ["first", "second"]) {
      await request(ctx.app).post("/activities").set("Authorization", fan.auth).send({ verb: "comment", targetId: "post-1", targetOwner: owner.id, text });
    }
    await request(ctx.app).post("/activities").set("Authorization", owner.auth).send({ verb: "like", targetId: "post-1", targetOwner: owner.id });
    const list = await request(ctx.app).get("/notifications").set("Authorization", owner.auth);
    expect(list.body.items.map((n: { text: string }) => n.text)).toEqual(["second", "first"]);
  });

  it("caches the unread count and invalidates it on changes", async () => {
    const owner = await user("owner");
    const fan = await user("fan");
    await request(ctx.app).post("/activities").set("Authorization", fan.auth).send({ verb: "comment", targetId: "p", targetOwner: owner.id, text: "hi" });
    const count = () => request(ctx.app).get("/notifications/unread-count").set("Authorization", owner.auth);
    expect((await count()).body.count).toBe(1);
    expect(await ctx.redis.get(`pulse:unread:${owner.id}`)).toBe("1");
    await request(ctx.app).post("/activities").set("Authorization", fan.auth).send({ verb: "comment", targetId: "p", targetOwner: owner.id, text: "again" });
    expect((await count()).body.count).toBe(2);
    expect((await request(ctx.app).post("/notifications/read-all").set("Authorization", owner.auth)).body.updated).toBe(2);
    expect((await count()).body.count).toBe(0);
  });

  it("paginates with a stable cursor", async () => {
    const owner = await user("owner");
    const fan = await user("fan");
    for (let i = 0; i < 5; i++) {
      await request(ctx.app).post("/activities").set("Authorization", fan.auth).send({ verb: "comment", targetId: `p${i}`, targetOwner: owner.id, text: `c${i}` });
    }
    const p1 = await request(ctx.app).get("/notifications?limit=2").set("Authorization", owner.auth);
    const p2 = await request(ctx.app).get(`/notifications?limit=2&cursor=${p1.body.nextCursor}`).set("Authorization", owner.auth);
    const p3 = await request(ctx.app).get(`/notifications?limit=2&cursor=${p2.body.nextCursor}`).set("Authorization", owner.auth);
    const texts = [...p1.body.items, ...p2.body.items, ...p3.body.items].map((n: { text: string }) => n.text);
    expect(texts).toEqual(["c4", "c3", "c2", "c1", "c0"]);
    expect(p3.body.nextCursor).toBeNull();
    expect((await request(ctx.app).get("/notifications?cursor=bad").set("Authorization", owner.auth)).status).toBe(400);
  });

  it("only lets the recipient mark a notification read", async () => {
    const owner = await user("owner");
    const fan = await user("fan");
    await request(ctx.app).post("/activities").set("Authorization", fan.auth).send({ verb: "comment", targetId: "p", targetOwner: owner.id, text: "hi" });
    const [n] = (await request(ctx.app).get("/notifications").set("Authorization", owner.auth)).body.items;
    expect((await request(ctx.app).post(`/notifications/${n._id}/read`).set("Authorization", fan.auth)).status).toBe(404);
    expect((await request(ctx.app).post(`/notifications/${n._id}/read`).set("Authorization", owner.auth)).status).toBe(204);
  });
});

describe("follows and feed", () => {
  it("follow notifies once and the feed shows followees' activity", async () => {
    const a = await user("alice");
    const b = await user("bob");
    expect((await request(ctx.app).post(`/users/${b.id}/follow`).set("Authorization", a.auth)).status).toBe(204);
    await request(ctx.app).post(`/users/${b.id}/follow`).set("Authorization", a.auth); // idempotent
    expect(ctx.enqueued).toHaveLength(1);
    const bobNotes = await request(ctx.app).get("/notifications").set("Authorization", b.auth);
    expect(bobNotes.body.items[0].verb).toBe("follow");

    await request(ctx.app).post("/activities").set("Authorization", b.auth).send({ verb: "comment", targetId: "p", targetOwner: a.id, text: "hey" });
    const feed = await request(ctx.app).get("/feed").set("Authorization", a.auth);
    expect(feed.body.items[0].actor.username).toBe("bob");
    expect((await request(ctx.app).post(`/users/${a.id}/follow`).set("Authorization", a.auth)).status).toBe(400);
  });
});

describe("rate limiting", () => {
  it("returns 429 after the per-minute limit", async () => {
    await ctx.redis.quit();
    ctx = await setup({ rateLimitPerMin: 3 });
    const owner = await user("owner");
    const fan = await user("fan");
    const codes = [];
    for (let i = 0; i < 5; i++) {
      codes.push((await request(ctx.app).post("/activities").set("Authorization", fan.auth).send({ verb: "comment", targetId: "p", targetOwner: owner.id, text: "x" })).status);
    }
    expect(codes).toEqual([202, 202, 202, 429, 429]);
  });
});
