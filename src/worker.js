import { DurableObject } from "cloudflare:workers";
import { createInitialState, reduce, publicView, ROOM_ALPHABET, isRoomCode } from "../public/js/core.js";

const ROOM_TTL_MS = 7 * 24 * 60 * 60 * 1000; // rooms clean themselves up after a week
const MAX_BODY = 200_000;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

function randomCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return [...bytes].map((b) => ROOM_ALPHABET[b % ROOM_ALPHABET.length]).join("");
}
function randomKey() {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const parts = url.pathname.split("/").filter(Boolean); // ["api","rooms",code,"ws"]

    if (parts[0] !== "api") return env.ASSETS.fetch(request);

    // POST /api/rooms  → create a room, returns { code, hostKey }
    if (parts[1] === "rooms" && parts.length === 2 && request.method === "POST") {
      const raw = await request.text();
      if (raw.length > MAX_BODY) return json({ error: "That game is too large." }, 413);
      let body;
      try { body = JSON.parse(raw); } catch { return json({ error: "Invalid game data." }, 400); }
      if (!body?.game?.categories?.length) return json({ error: "The game has no categories." }, 400);
      for (let i = 0; i < 8; i++) {
        const code = randomCode();
        const stub = env.ROOMS.get(env.ROOMS.idFromName(code));
        const res = await stub.init(body);
        if (res.ok) return json({ code, hostKey: res.hostKey });
      }
      return json({ error: "Couldn't create a room. Try again." }, 503);
    }

    const code = (parts[2] || "").toUpperCase();
    if (parts[1] !== "rooms" || !isRoomCode(code) || code === "LOCAL") return json({ error: "Not found" }, 404);
    const stub = env.ROOMS.get(env.ROOMS.idFromName(code));

    // GET /api/rooms/:code → does it exist?
    if (parts.length === 3 && request.method === "GET") return json({ exists: await stub.exists() });

    // GET /api/rooms/:code/ws?role=tv|host&key=…  (WebSocket)
    if (parts[3] === "ws") {
      if (request.headers.get("Upgrade") !== "websocket") return json({ error: "Expected WebSocket" }, 426);
      return stub.fetch(request);
    }
    return json({ error: "Not found" }, 404);
  },
};

export class GameRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.state = null;
    this.hostKey = null;
    // Keep-alive pings are answered without waking the object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async load() {
    if (this.state === null) {
      this.state = (await this.ctx.storage.get("state")) || false;
      this.hostKey = (await this.ctx.storage.get("hostKey")) || null;
    }
    return this.state;
  }

  async exists() {
    return !!(await this.load());
  }

  async init(body) {
    if (await this.load()) return { ok: false };
    this.state = createInitialState(body);
    this.hostKey = randomKey();
    await this.ctx.storage.put({ state: this.state, hostKey: this.hostKey });
    await this.ctx.storage.setAlarm(Date.now() + ROOM_TTL_MS);
    return { ok: true, hostKey: this.hostKey };
  }

  async alarm() {
    for (const ws of this.ctx.getWebSockets()) ws.close(1001, "Room expired");
    await this.ctx.storage.deleteAll();
    this.state = false;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const role = url.searchParams.get("role") === "host" ? "host" : "tv";
    if (!(await this.load())) return new Response("Room not found", { status: 404 });
    if (role === "host" && url.searchParams.get("key") !== this.hostKey) {
      return new Response("Wrong host key", { status: 403 });
    }
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server, [role]);
    server.send(this.message(role));
    if (role === "tv") this.broadcast("host");
    return new Response(null, { status: 101, webSocket: client });
  }

  // How many TV screens are connected right now (shown on the host).
  tvCount(exclude) {
    return this.ctx.getWebSockets("tv").filter((ws) => ws !== exclude && ws.readyState === 1).length;
  }

  message(role, exclude) {
    const state = role === "host" ? this.state : publicView(this.state);
    return JSON.stringify({ type: "state", state, now: Date.now(), tvs: this.tvCount(exclude) });
  }

  broadcast(onlyRole, exclude) {
    for (const sock of this.ctx.getWebSockets(onlyRole)) {
      if (sock === exclude) continue;
      try { sock.send(this.message(this.ctx.getTags(sock)[0], exclude)); } catch {}
    }
  }

  async webSocketMessage(ws, data) {
    await this.load();
    let msg;
    try { msg = JSON.parse(typeof data === "string" ? data : new TextDecoder().decode(data)); } catch { return; }
    if (msg.type === "sync") { ws.send(this.message(this.ctx.getTags(ws)[0])); return; }
    if (msg.type !== "action" || !this.ctx.getTags(ws).includes("host")) return;

    const next = reduce(this.state, msg.action, Date.now());
    if (next === this.state) { ws.send(this.message("host")); return; }
    this.state = next;
    await this.ctx.storage.put("state", next);
    // Any activity pushes the cleanup out another week.
    await this.ctx.storage.setAlarm(Date.now() + ROOM_TTL_MS);
    this.broadcast();
  }

  async webSocketClose(ws, code) {
    try { ws.close(code === 1005 ? 1000 : code, "closing"); } catch {}
    if (this.ctx.getTags(ws).includes("tv") && (await this.load())) this.broadcast("host", ws);
  }
}
