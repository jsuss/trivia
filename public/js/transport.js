// Connects a screen to a game room.
//  - Online rooms: WebSocket to the Durable Object, with auto-reconnect.
//  - LOCAL room: everything stays in this browser (BroadcastChannel between
//    two windows on one laptop). The host window owns the state.
import { reduce, publicView } from "./core.js";

const LOCAL_KEY = "qb-local-state";

export function connect({ room, role, hostKey, onState, onStatus }) {
  return room === "LOCAL" ? connectLocal({ role, onState, onStatus }) : connectOnline({ room, role, hostKey, onState, onStatus });
}

function connectOnline({ room, role, hostKey, onState, onStatus }) {
  let ws = null;
  let retry = 0;
  let pingTimer = null;
  let closed = false;
  let lastState = null;

  const open = () => {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const q = new URLSearchParams({ role });
    if (role === "host") q.set("key", hostKey || "");
    ws = new WebSocket(`${proto}//${location.host}/api/rooms/${room}/ws?${q}`);
    onStatus?.(retry ? "reconnecting" : "connecting");
    ws.onopen = () => {
      retry = 0;
      onStatus?.("online");
      clearInterval(pingTimer);
      pingTimer = setInterval(() => ws.readyState === 1 && ws.send("ping"), 20000);
    };
    ws.onmessage = (e) => {
      if (e.data === "pong") return;
      const msg = JSON.parse(e.data);
      if (msg.type === "state") {
        lastState = msg.state;
        onState(msg.state, msg.now - Date.now(), { tvs: msg.tvs });
      }
    };
    ws.onclose = (e) => {
      clearInterval(pingTimer);
      if (closed) return;
      if (e.code === 1001 && e.reason === "Room expired") { onStatus?.("gone"); return; }
      onStatus?.("reconnecting");
      // A refused upgrade (bad key / missing room) shows up as 1006 with no open.
      setTimeout(async () => {
        if (retry >= 2) {
          const r = await fetch(`/api/rooms/${room}`).then((x) => x.json()).catch(() => null);
          if (r && !r.exists) { onStatus?.("gone"); return; }
        }
        open();
      }, Math.min(8000, 500 * 2 ** retry++));
    };
  };
  open();
  // Phones/iPads drop sockets when they sleep: reconnect as soon as we're visible.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && ws && ws.readyState > 1) { retry = 0; open(); }
  });

  return {
    send(action) {
      if (ws && ws.readyState === 1) { ws.send(JSON.stringify({ type: "action", action })); return true; }
      return false;
    },
    get state() { return lastState; },
    close() { closed = true; ws?.close(); },
  };
}

function connectLocal({ role, onState, onStatus }) {
  const ch = new BroadcastChannel("qb-local");
  let state = null;
  try { state = JSON.parse(localStorage.getItem(LOCAL_KEY) || "null"); } catch {}
  const emit = () => onState(role === "host" ? state : publicView(state), 0, { tvs: null });
  const save = () => { try { localStorage.setItem(LOCAL_KEY, JSON.stringify(state)); } catch {} };

  ch.onmessage = (e) => {
    const m = e.data;
    if (role === "host" && m.type === "hello" && state) ch.postMessage({ type: "state", state });
    if (role === "tv" && m.type === "state") { state = m.state; emit(); }
  };
  onStatus?.("local");
  if (state) emit();
  if (role === "tv") ch.postMessage({ type: "hello" });

  return {
    send(action) {
      if (role !== "host" || !state) return false;
      const next = reduce(state, action, Date.now());
      if (next !== state) { state = next; save(); ch.postMessage({ type: "state", state }); }
      emit();
      return true;
    },
    get state() { return state; },
    close() { ch.close(); },
  };
}

export function startLocalGame(initialState) {
  localStorage.setItem(LOCAL_KEY, JSON.stringify(initialState));
}
