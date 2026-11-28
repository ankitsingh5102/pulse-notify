/**
 * Load test against a running API (npm run dev first, with RATE_LIMIT_PER_MIN raised).
 * Measures the cached unread-count read path and the write path (create activity -> enqueue).
 * Usage: npm run loadtest   (env: API_URL, DURATION, CONNECTIONS)
 */
import autocannon from "autocannon";

const API = process.env.API_URL ?? "http://localhost:4100";
const duration = Number(process.env.DURATION ?? 10);
const connections = Number(process.env.CONNECTIONS ?? 50);

async function register(username: string) {
  const res = await fetch(`${API}/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, displayName: username, password: "password123" }),
  });
  if (!res.ok) throw new Error(`register failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as { token: string; user: { id: string } };
}

function run(title: string, opts: autocannon.Options) {
  return new Promise<autocannon.Result>((resolve, reject) => {
    autocannon({ duration, connections, ...opts }, (err, result) => (err ? reject(err) : resolve(result)));
  }).then((r) => {
    console.log(
      `${title.padEnd(34)} ${Math.round(r.requests.average).toString().padStart(6)} req/s   ` +
        `p50 ${r.latency.p50} ms   p99 ${r.latency.p99} ms   non-2xx ${r.non2xx}   errors ${r.errors}`,
    );
    return r;
  });
}

const suffix = Date.now().toString(36);
const owner = await register(`lt_owner_${suffix}`);
const fan = await register(`lt_fan_${suffix}`);
console.log(`Load test: ${connections} connections x ${duration}s against ${API}\n`);

await run("GET /notifications/unread-count", {
  url: `${API}/notifications/unread-count`,
  headers: { Authorization: `Bearer ${owner.token}` },
});

await run("POST /activities (comment)", {
  url: `${API}/activities`,
  method: "POST",
  headers: { Authorization: `Bearer ${fan.token}`, "Content-Type": "application/json" },
  body: JSON.stringify({ verb: "comment", targetId: "post-lt", targetOwner: owner.user.id, text: "load test" }),
});
