import { connect } from "./transport.js";
import { formatMoney, isRoomCode, tileKey } from "./core.js";
import { sfx, unlockAudio } from "./sounds.js";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

let state = null;
let clockOffset = 0;
let lastKey = null;
let lastPhase = null;
let lastScores = {};
let lastSeq = -1;
let beepedFor = null;
let tickedSecond = null;
let wakeLock = null;

// ---------------------------------------------------------------- joining
async function start() {
  let room = (params.get("room") || "").toUpperCase();
  if (!isRoomCode(room)) return showJoin();
  if (room !== "LOCAL") {
    const r = await fetch(`/api/rooms/${room}`).then((x) => x.json()).catch(() => null);
    if (r && !r.exists) return showJoin(`There's no game with code ${room}. Check the code on the host's screen.`);
  }
  try { localStorage.setItem("qb-last-room", room); } catch {}
  $("roomTag").textContent = room === "LOCAL" ? "This laptop only" : `Room ${room}`;
  $("tapStart").hidden = false;
  connect({ room, role: "tv", onState, onStatus });
}

function showJoin(err) {
  $("join").hidden = false;
  document.body.classList.add("pointer");
  const input = $("codeInput");
  try { input.value = err ? "" : localStorage.getItem("qb-last-room") || ""; } catch {}
  if (err) { $("joinErr").hidden = false; $("joinErr").textContent = err; }
  input.focus();
}
$("joinForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const code = $("codeInput").value.trim().toUpperCase();
  if (!isRoomCode(code)) {
    $("joinErr").hidden = false;
    $("joinErr").textContent = "Room codes are 4 letters, like BKTZ.";
    return;
  }
  location.search = `?room=${code}`;
});

$("tapStart").addEventListener("click", async () => {
  $("tapStart").hidden = true;
  unlockAudio();
  const el = document.documentElement;
  try { await (el.requestFullscreen?.() || el.webkitRequestFullscreen?.()); } catch {}
  requestWakeLock();
});

async function requestWakeLock() {
  try { wakeLock = await navigator.wakeLock?.request("screen"); } catch {}
}
document.addEventListener("visibilitychange", () => {
  // Wake locks are released when the page is hidden; take it back on return.
  if (document.visibilityState === "visible" && $("tapStart").hidden) requestWakeLock();
});

// Show the cursor briefly when the mouse moves (it's hidden during play).
let cursorTimer;
addEventListener("mousemove", () => {
  document.body.classList.add("pointer");
  clearTimeout(cursorTimer);
  cursorTimer = setTimeout(() => $("join").hidden && document.body.classList.remove("pointer"), 2000);
});

function onStatus(s) {
  const pill = $("status");
  if (s === "online" || s === "local") { pill.hidden = true; return; }
  pill.hidden = false;
  pill.textContent = s === "gone" ? "This game has ended" : "Reconnecting…";
}

// ---------------------------------------------------------------- render
function onState(next, offset) {
  if (!next) return;
  if (next.seq < lastSeq && next.seq !== 0) return;
  lastSeq = next.seq;
  clockOffset = offset;
  const prev = state;
  state = next;
  renderBoard();
  renderScores(prev);
  renderClue(prev);
  renderStandings();
}

function renderBoard() {
  const cats = state.game.categories;
  const rows = Math.max(...cats.map((c) => c.clues.length), 1);
  const board = $("board");
  board.style.setProperty("--cols", cats.length);
  board.style.setProperty("--rows", rows);
  const html = [];
  cats.forEach((cat) => html.push(`<div class="cat">${esc(cat.name)}</div>`));
  for (let r = 0; r < rows; r++) {
    cats.forEach((cat, c) => {
      const cl = cat.clues[r];
      const used = !cl || state.used.includes(tileKey(c, r));
      html.push(`<div class="tile${used ? " used" : ""}" data-k="${tileKey(c, r)}" style="grid-column:${c + 1};grid-row:${r + 2}">${cl ? "$" + cl.value.toLocaleString("en-US") : ""}</div>`);
    });
  }
  board.innerHTML = html.join("");
}

function renderScores(prev) {
  const prevScores = Object.fromEntries((prev?.teams || []).map((t) => [t.id, t.score]));
  $("scores").innerHTML = state.teams
    .map((t) => {
      const bump = prev && prevScores[t.id] !== undefined && prevScores[t.id] !== t.score;
      return `<div class="score${bump ? " bump" : ""}"><span class="score-name">${esc(t.name)}</span><span class="score-pts${t.score < 0 ? " neg" : ""}">${formatMoney(t.score)}</span></div>`;
    })
    .join("");
  if (prev) {
    const up = state.teams.some((t) => prevScores[t.id] !== undefined && t.score > prevScores[t.id]);
    const down = state.teams.some((t) => prevScores[t.id] !== undefined && t.score < prevScores[t.id]);
    if (up) sfx.correct(); else if (down) sfx.wrong();
  }
}

function renderClue(prev) {
  const card = $("clue");
  const showing = state.current && (state.phase === "clue" || state.phase === "answer");
  if (!showing) { card.hidden = true; lastKey = null; lastPhase = state.phase; return; }
  const { c, r } = state.current;
  const cat = state.game.categories[c];
  const cl = cat.clues[r];
  const key = tileKey(c, r);
  $("clueCat").textContent = cat.name;
  $("clueVal").textContent = formatMoney(cl.value);
  const text = $("clueText");
  text.textContent = cl.clue;
  text.style.setProperty("--fs", fitSize(cl.clue.length, [[50, 9], [100, 7.6], [170, 6.4], [260, 5.3]], 4.4));
  const ans = $("clueAnswer");
  const answerShown = state.phase === "answer";
  ans.hidden = !answerShown;
  ans.textContent = cl.answer;
  ans.style.setProperty("--afs", fitSize(cl.answer.length, [[18, 9], [36, 7], [60, 5.6]], 4.6));
  if (answerShown && lastPhase !== "answer") {
    ans.classList.remove("show"); void ans.offsetWidth; ans.classList.add("show");
    sfx.reveal();
  }
  const opened = key !== lastKey;
  card.hidden = false;
  if (opened) {
    sfx.open();
    zoomFromTile(card, key);
  }
  lastKey = key;
  lastPhase = state.phase;
}

function zoomFromTile(card, key) {
  if (reduceMotion || !card.animate) return;
  const tile = document.querySelector(`.tile[data-k="${key}"]`);
  if (!tile) return;
  const a = tile.getBoundingClientRect();
  const b = card.getBoundingClientRect();
  if (!b.width || !b.height) return;
  card.animate(
    [
      { transform: `translate(${a.left - b.left}px, ${a.top - b.top}px) scale(${a.width / b.width}, ${a.height / b.height})`, opacity: 0.4 },
      { transform: "none", opacity: 1 },
    ],
    { duration: 460, easing: "cubic-bezier(.2,.8,.2,1)" }
  );
}

function renderStandings() {
  const box = $("standings");
  box.hidden = state.phase !== "scores";
  if (box.hidden) return;
  const ranked = [...state.teams].sort((a, b) => b.score - a.score);
  $("standingsList").innerHTML = ranked
    .map((t, i) => `<li><span class="rank">${i + 1}</span><span>${esc(t.name)}</span><span class="money${t.score < 0 ? " neg" : ""}" style="color:${t.score < 0 ? "var(--berry)" : "var(--marigold)"}">${formatMoney(t.score)}</span></li>`)
    .join("");
}

// ---------------------------------------------------------------- timer
function tickTimer() {
  requestAnimationFrame(tickTimer);
  if (!state) return;
  const t = state.timer;
  const el = $("timer");
  if (!t || (!t.endsAt && t.remaining == null)) { el.className = "timer idle"; return; }
  const now = Date.now() + clockOffset;
  const left = t.endsAt ? Math.max(0, t.endsAt - now) : t.remaining;
  const frac = t.duration ? Math.min(1, left / t.duration) : 0;
  const secs = Math.ceil(left / 1000);
  $("timerFill").style.transform = `scaleX(${frac})`;
  $("timerNum").textContent = secs;
  el.className = "timer" + (left === 0 ? " done" : secs <= 3 ? " low" : "") + (t.endsAt ? "" : " paused");
  if (t.endsAt && secs <= 3 && secs > 0 && tickedSecond !== `${t.endsAt}:${secs}`) {
    tickedSecond = `${t.endsAt}:${secs}`;
    sfx.tick();
  }
  if (t.endsAt && left === 0 && beepedFor !== t.endsAt) {
    beepedFor = t.endsAt;
    sfx.timeUp();
  }
}
requestAnimationFrame(tickTimer);

function fitSize(len, steps, min) {
  for (const [max, size] of steps) if (len <= max) return `${size}vmin`;
  return `${min}vmin`;
}
function esc(s) {
  return String(s).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}

start();
