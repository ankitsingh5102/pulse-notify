export interface Session { token: string; user: { id: string; username: string; displayName: string } }
export interface Person { id: string; username: string; displayName: string; following: boolean }
export interface Actor { _id: string; username: string; displayName: string }
export interface Notification {
  _id: string; verb: "like" | "comment" | "follow" | "mention"; targetId: string;
  actors: Actor[]; actorCount: number; text?: string; read: boolean; createdAt: string; updatedAt: string;
}
export interface FeedItem { _id: string; verb: string; targetId: string; text?: string; actor: Actor; createdAt: string }

export function client(token?: string) {
  async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(`/api${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `HTTP ${res.status}`);
    return res.status === 204 ? (undefined as T) : res.json();
  }
  return {
    login: (username: string, password: string) => call<Session>("/auth/login", { method: "POST", body: JSON.stringify({ username, password }) }),
    register: (username: string, displayName: string, password: string) =>
      call<Session>("/auth/register", { method: "POST", body: JSON.stringify({ username, displayName, password }) }),
    users: () => call<Person[]>("/users"),
    follow: (id: string, on: boolean) => call<void>(`/users/${id}/follow`, { method: on ? "POST" : "DELETE" }),
    act: (body: { verb: string; targetId: string; targetOwner: string; text?: string; mentions?: string[] }) =>
      call<{ id: string }>("/activities", { method: "POST", body: JSON.stringify(body) }),
    notifications: (cursor?: string) =>
      call<{ items: Notification[]; nextCursor: string | null }>(`/notifications?limit=15${cursor ? `&cursor=${cursor}` : ""}`),
    readOne: (id: string) => call<void>(`/notifications/${id}/read`, { method: "POST" }),
    readAll: () => call<{ updated: number }>("/notifications/read-all", { method: "POST" }),
    feed: () => call<{ items: FeedItem[] }>("/feed?limit=15"),
  };
}

export function describe(n: Notification) {
  const [first] = n.actors;
  const who = first ? first.displayName : "Someone";
  const others = n.actorCount - 1;
  const subject = others > 0 ? `${who} and ${others} other${others > 1 ? "s" : ""}` : who;
  switch (n.verb) {
    case "like": return `${subject} liked your post ${n.targetId}`;
    case "comment": return `${subject} commented on ${n.targetId}: “${n.text ?? ""}”`;
    case "follow": return `${subject} started following you`;
    case "mention": return `${subject} mentioned you: “${n.text ?? ""}”`;
  }
}

export function timeAgo(iso: string) {
  const s = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}
