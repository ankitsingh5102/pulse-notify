# Pulse: real-time notifications and activity feed

A production-style notification service, like the bell icon in a social or SaaS app. Users follow, like, comment and mention each other. Notifications are created asynchronously, **grouped intelligently** ("Mei and 3 others liked your post") and **pushed instantly over WebSockets**, and the setup scales across multiple API instances.

**Stack:** Node.js · TypeScript · Express · MongoDB (Mongoose) · Redis · BullMQ · Socket.IO · React · Docker · Vitest · GitHub Actions

![Pulse dashboard](docs/screenshot.jpg)

## Features

- **Async fan-out with a job queue**: API requests only save the activity and enqueue a job, so the response time doesn't depend on how many people get notified. A separate **BullMQ worker** creates the notifications, with retries and exponential backoff.
- **Notification grouping**: likes on the same post and new followers merge into one notification inside a configurable time window. Repeat actions by the same user don't inflate the count, and the actor list is capped so popular posts don't grow one document forever.
- **Real-time delivery**: Socket.IO with JWT-authenticated sockets and per-user rooms. Workers publish over **Redis pub/sub**. The **Socket.IO Redis adapter** routes events to whichever instance holds the user's socket, and a Redis `SET NX` lock makes sure each event is emitted exactly once.
- **Cached unread counts**: unread counts live in Redis and are invalidated on every change, so the badge stays fast and accurate.
- **Cursor pagination**: on `(createdAt, _id)`, so pages stay stable while new notifications arrive.
- **Rate limiting**: a Redis fixed window per user (or per IP), shared by all instances, with `X-RateLimit-*` headers.
- **Activity feed**: recent activity from people you follow (fan-out on read).
- **Security basics**: bcrypt password hashing, JWT auth, zod validation on every input, ownership checks (only the recipient can mark a notification read).
- **Tested end to end**: 17 tests, including a full **HTTP → MongoDB → BullMQ → worker → Redis → Socket.IO client** pipeline test against real Mongo and Redis, which also runs in CI.

## Architecture

```
            ┌──────────────┐  POST /activities   ┌──────────────┐  add job   ┌──────────┐
 React ───► │  API (N×)    │ ───────────────────►│   MongoDB    │            │  BullMQ  │
 (Vite)     │ Express +    │ ────────────────────────────────────────────────►  queue   │
   ▲        │ Socket.IO    │                     └──────────────┘            └────┬─────┘
   │ ws     └──────▲───────┘                            ▲                         │
   │               │ Redis pub/sub +                    │ notifications           ▼
   └───────────────┤ Socket.IO Redis adapter            └──────────────── ┌──────────────┐
                   └──────────────────────────────────────────────────────│  Worker (N×) │
                                                     publish event        │ group, cache │
                                                                          └──────────────┘
```

| Path | What it does |
|---|---|
| `server/src/app.ts` | REST API: auth, follows, activities, feed, notifications |
| `server/src/services/notifier.ts` | Fan-out logic: recipients, grouping, cache invalidation, publish |
| `server/src/services/notifications.ts` | Cursor pagination and cached unread counts |
| `server/src/realtime.ts` | Socket.IO auth, rooms, Redis adapter, exactly-once emit |
| `server/src/worker.ts` | BullMQ worker process |
| `server/src/middleware/rateLimit.ts` | Redis rate limiter |
| `web/` | React dashboard with a live notification bell |
| `loadtest/` | autocannon load test |

## Quick start

Requires Node.js 18+ and Docker.

```bash
git clone <this repo> && cd pulse-notify
docker compose up -d          # MongoDB + Redis
cp .env.example .env
npm install
npm run seed                  # demo users: priya, daniel, mei, alex (password: password123)
npm run dev                   # API :4100 + worker + web :5174
```

Open http://localhost:5174 in two browser windows (one private), log in as two different demo users, and like, comment on, follow or mention each other. The other window's bell updates instantly.

## API

All endpoints except auth and health need `Authorization: Bearer <token>`.

| Method | Path | Description |
|---|---|---|
| POST | `/auth/register`, `/auth/login` | Returns `{ token, user }` |
| GET | `/users` | People, with whether you follow them |
| POST / DELETE | `/users/:id/follow` | Follow (notifies once) / unfollow |
| POST | `/activities` | `{ verb: like\|comment\|mention, targetId, targetOwner, text?, mentions? }` → 202 queued |
| GET | `/feed?limit&cursor` | Activity from people you follow |
| GET | `/notifications?limit&cursor` | Paginated notifications, newest first |
| GET | `/notifications/unread-count` | Cached unread count |
| POST | `/notifications/:id/read`, `/notifications/read-all` | Mark read |
| GET | `/health` | Mongo and Redis status |

**WebSocket events** (connect with `auth: { token }`): `notification` (new or updated notification) and `unread` (`{ count }`).

## Tests

```bash
docker compose up -d
npm test         # 17 tests: unit, API integration, and the end-to-end real-time pipeline
npm run typecheck
```

## Load test

With `npm run dev` running and `RATE_LIMIT_PER_MIN` raised in `.env`:

```bash
npm run loadtest   # env: DURATION=10 CONNECTIONS=50 API_URL=http://localhost:4100
```

Measured on an Apple M2 laptop: one API process in dev mode (`tsx`), one worker, MongoDB and Redis in Docker, 50 connections for 10 seconds:

| Endpoint | Throughput | p50 | p99 | Errors |
|---|---|---|---|---|
| `GET /notifications/unread-count` (Redis cached) | ~1,680 req/s | 27 ms | 54 ms | 0 |
| `POST /activities` (write + enqueue) | ~440 req/s | 113 ms | 189 ms | 0 |

The worker drained the queue with 0 failed jobs. These are single-process dev-mode numbers. Running compiled JS (`npm run build && npm start`) and more API or worker instances scales them horizontally, since all shared state is in Mongo and Redis.

## Design decisions

- **Why a queue instead of creating notifications in the request?** Fan-out cost grows with the number of recipients (mentions, followers). Moving it to a worker keeps API latency flat, and failures are retried instead of lost.
- **Why group in the worker?** One atomic `findOneAndUpdate` with `$push`/`$slice` and `$inc` merges a new actor into a recent unread notification. That avoids read-modify-write races between concurrent workers.
- **Why Redis pub/sub plus the Socket.IO adapter?** Workers don't hold sockets. Publishing an event lets any API instance deliver it, and the adapter forwards it to the instance where the user is connected.
- **Fan-out on read for the feed**: simple and correct at small scale. At larger scale, the next step is fan-out on write into per-user feed lists in Redis.

## Roadmap

- Notification preferences and mute per type
- Email or push digests for offline users (scheduled BullMQ jobs)
- Fan-out-on-write feed for very large follower counts
- React Native client

## License

MIT © Ankit Singh Solanki
