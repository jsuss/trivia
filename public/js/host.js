import { connect } from "./transport.js";
import { formatMoney, isRoomCode, tileKey, currentClue } from "./core.js";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const room = (params.get("room") || "").toUpperCase();

let state = null;
let clockOffset = 0;
let meta = {};
let editUsed = false;
let adjusting = null; // team id with the score editor open
let conn = null;

// ---------------------------------------------------------------- host key
function hostKey() {
  const hash = new URLSearchParams(location.hash.slice(1));
  const k = hash.get("k");
  if (k) {
    try { localStorage.setItem(`qb-host-${room}`, k); } catch {}
    history.replaceState(null, "", location.pathname + location.search);
    return k;
  }
  try { return localStorage.getItem(`qb-host-${room}`); } catch { return null; }
}

function boot() {
  if (!isRoomCode(room)) { location.href = "/"; return; }
  $("room").textContent = room === "LOCAL" ? "This laptop" : room;
  const key = room === "LOCAL" ? null : hostKey();
  if (room !== "LOCAL" && !key) {
    document.querySelector(".host-main").innerHTML =
      `<section class="panel"><h2>This device isn't the host for ${room}</h2><p class="hint">On the device running the game, open Menu → Host from another device, then open that link here.</p><a class="btn primary" href="/" style="text-decoration:none;display:inline-block">Set up a new game</a></section>`;
    return;
  }
  conn = connect({ room, role: "host", hostKey: key, onState, onStatus });
  if (params.get("new") === "1") {
    $("connect").hidden = false;
    renderConnect();
    history.replaceState(null, "", `/host?room=${room}`);
  }
}

function send(action) {
  if (!conn || !conn.send(action)) toast("Not connected. Reconnecting…", true);
}

function onStatus(s) {
  $("dot").className = "dot " + s;
  $("dot").title = { online: "Connected", local: "This laptop only", reconnecting: "Reconnecting", connecting: "Connecting", gone: "Game ended" }[s] || s;
  if (s === "gone") toast("This game has ended or expired. Set up a new one.", true, 0);
  if (s === "reconnecting") toast("Connection lost. Reconnecting…", true);
  if (s === "online") hideToast();
}

function onState(next, offset) {
  if (!next) return;
  state = next;
  clockOffset = offset;
  render();
}

// ---------------------------------------------------------------- render
function render() {
  $("title").textContent = state.game.title;
  const showingClue = state.current && (state.phase === "clue" || state.phase === "answer");
  $("boardPanel").hidden = !!showingClue;
  $("nowPanel").hidden = !showingClue;
  $("timerPanel").hidden = !showingClue;
  $("scoresBtn").textContent = state.phase === "scores" ? "Hide scoreboard on TV" : "Show scoreboard on TV";
  renderBoard();
  if (showingClue) renderNow();
  renderTeams(showingClue);
  renderSettings();
}

function renderBoard() {
  const cats = state.game.categories;
  const rows = Math.max(...cats.map((c) => c.clues.length), 1);
  const el = $("miniBoard");
  el.style.setProperty("--cols", cats.length);
  el.classList.toggle("edit-used", editUsed);
  const html = cats.map((c) => `<div class="mini-cat">${esc(c.name)}</div>`);
  for (let r = 0; r < rows; r++) {
    cats.forEach((cat, c) => {
      const cl = cat.clues[r];
      if (!cl) { html.push("<div></div>"); return; }
      const used = state.used.includes(tileKey(c, r));
      html.push(`<button class="mini-tile${used ? " used" : ""}" data-c="${c}" data-r="${r}" aria-label="${esc(cat.name)} ${cl.value}${used ? ", used" : ""}">${cl.value}</button>`);
    });
  }
  el.innerHTML = html.join("");
}

$("miniBoard").addEventListener("click", (e) => {
  const b = e.target.closest(".mini-tile");
  if (!b) return;
  const c = +b.dataset.c, r = +b.dataset.r;
  if (editUsed) return send({ type: "toggleUsed", c, r });
  if (state.used.includes(tileKey(c, r))) {
    toast("Already played. Use “Fix used squares” to bring it back.");
    return;
  }
  send({ type: "open", c, r });
});
$("editUsedBtn").addEventListener("click", () => {
  editUsed = !editUsed;
  $("editUsedBtn").setAttribute("aria-pressed", editUsed);
  $("editUsedBtn").textContent = editUsed ? "Done fixing" : "Fix used squares";
  $("editUsedHint").hidden = !editUsed;
  renderBoard();
});

function renderNow() {
  const cl = currentClue(state);
  $("nowCat").textContent = cl.category;
  $("nowVal").textContent = formatMoney(cl.value);
  $("nowClue").textContent = cl.clue;
  $("nowAns").textContent = cl.answer || "(no answer entered)";
  $("nowNote").hidden = !cl.note;
  $("nowNote").textContent = cl.note ? `Note: ${cl.note}` : "";
  const revealed = state.phase === "answer";
  $("ansLbl").textContent = revealed ? "Answer (showing on TV)" : "Answer (only you can see this)";
  $("revealBtn").textContent = revealed ? "Hide answer on TV" : "Show answer on TV";
  $("revealBtn").className = revealed ? "btn" : "btn primary";
  $("doneBtn").className = revealed ? "btn primary" : "btn";
  $("tAnswer").textContent = `Answer timer (${state.settings.answerSeconds}s)`;
  $("tAnswer").hidden = !state.settings.answerSeconds;
}

$("revealBtn").addEventListener("click", () => send({ type: state.phase === "answer" ? "hideAnswer" : "reveal" }));
$("doneBtn").addEventListener("click", () => send({ type: "close" }));
$("cancelBtn").addEventListener("click", () => send({ type: "close", markUsed: false }));

function renderTeams(showingClue) {
  const value = showingClue ? currentClue(state).value : 0;
  const wrongLabel = state.settings.wrongLoses ? `✗ −$${value.toLocaleString("en-US")}` : "✗ Wrong";
  $("teams").innerHTML = state.teams
    .map((t) => {
      const open = adjusting === t.id;
      return `<div class="team-row" data-id="${t.id}">
        <span class="team-name">${esc(t.name)}</span>
        <button class="team-score${t.score < 0 ? " neg" : ""}" data-act="edit" aria-label="Change ${esc(t.name)}'s score">${formatMoney(t.score)}</button>
        ${showingClue ? `<div class="team-btns">
          <button class="btn good" data-act="correct">✓ +$${value.toLocaleString("en-US")}</button>
          <button class="btn bad" data-act="wrong">${wrongLabel}</button></div>` : ""}
        ${open ? `<div class="team-adjust">
          <input class="inp" type="text" value="${esc(t.name)}" data-field="name" aria-label="Team name" style="flex:1 1 140px">
          <input type="number" inputmode="numeric" value="${t.score}" data-field="score" aria-label="Score">
          <button class="btn" data-act="save">Save</button>
          <button class="btn ghost" data-act="remove">Remove team</button></div>` : ""}
      </div>`;
    })
    .join("");
  $("undoBtn").disabled = !state.history.length;
}

$("teams").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-act]");
  if (!btn) return;
  const row = btn.closest(".team-row");
  const teamId = row.dataset.id;
  const act = btn.dataset.act;
  if (act === "correct" || act === "wrong") send({ type: act, teamId });
  if (act === "edit") { adjusting = adjusting === teamId ? null : teamId; render(); }
  if (act === "save") {
    const name = row.querySelector('[data-field="name"]').value.trim();
    const score = row.querySelector('[data-field="score"]').value;
    const t = state.teams.find((x) => x.id === teamId);
    if (name && name !== t.name) send({ type: "renameTeam", teamId, name });
    if (score !== "" && Number(score) !== t.score) send({ type: "setScore", teamId, score: Number(score) });
    adjusting = null;
    render();
  }
  if (act === "remove") {
    const t = state.teams.find((x) => x.id === teamId);
    if (btn.dataset.confirm) { send({ type: "removeTeam", teamId }); adjusting = null; }
    else { btn.dataset.confirm = "1"; btn.textContent = `Tap again to remove ${t.name}`; }
  }
});
$("undoBtn").addEventListener("click", () => {
  const last = state.history[state.history.length - 1];
  const t = last && state.teams.find((x) => x.id === last.teamId);
  send({ type: "undo" });
  if (t) toast(`Undid ${last.delta > 0 ? "+" : "−"}$${Math.abs(last.delta).toLocaleString("en-US")} for ${t.name}`);
});
$("addTeamBtn").addEventListener("click", () => send({ type: "addTeam" }));

// ---------------------------------------------------------------- timer
$("tStart").addEventListener("click", () => {
  const t = state.timer;
  if (t.endsAt) send({ type: "timerPause" });
  else if (t.remaining != null) send({ type: "timerResume" });
  else send({ type: "timerStart", label: "clue" });
});
$("tAnswer").addEventListener("click", () => send({ type: "timerStart", label: "answer" }));
$("tPlus").addEventListener("click", () => send({ type: "timerAdd", seconds: 5 }));
$("tStop").addEventListener("click", () => send({ type: "timerStop" }));

function tick() {
  requestAnimationFrame(tick);
  if (!state || $("timerPanel").hidden) return;
  const t = state.timer;
  const el = $("bigTime");
  const running = !!t.endsAt;
  const paused = t.remaining != null;
  const left = running ? Math.max(0, t.endsAt - (Date.now() + clockOffset)) : paused ? t.remaining : null;
  el.textContent = left == null ? "–" : Math.ceil(left / 1000);
  el.className = "big-time" + (left === 0 ? " done" : left != null && left <= 3000 ? " low" : "");
  const label = running ? "Pause" : paused ? "Resume" : state.settings.clueSeconds ? `Start (${state.settings.clueSeconds}s)` : "Start";
  if ($("tStart").textContent !== label) $("tStart").textContent = label;
  $("tPlus").disabled = !running && !paused;
  $("tStop").disabled = !running && !paused;
}
requestAnimationFrame(tick);

// ---------------------------------------------------------------- menu
$("menuBtn").addEventListener("click", () => {
  const open = $("menu").hidden;
  $("menu").hidden = !open;
  $("menuBtn").setAttribute("aria-expanded", open);
  $("menuBtn").textContent = open ? "Close" : "Menu";
  if (open) scrollTo({ top: 0, behavior: "smooth" });
});
$("scoresBtn").addEventListener("click", () => send({ type: state.phase === "scores" ? "hideScores" : "showScores" }));
$("tvHelpBtn").addEventListener("click", () => {
  $("connect").hidden = false;
  renderConnect();
  $("connect").scrollIntoView({ behavior: "smooth" });
});
$("handoffBtn").addEventListener("click", async () => {
  if (room === "LOCAL") return toast("Games on this laptop only can't move to another device.", true);
  const k = localStorage.getItem(`qb-host-${room}`);
  const link = `${location.origin}/host?room=${room}#k=${k}`;
  if (navigator.share) {
    try { await navigator.share({ title: `Host ${room}`, url: link }); return; } catch {}
  }
  await copy(link, "Host link copied. Open it on the other device. Anyone with this link can run the game.");
});
$("resetBtn").addEventListener("click", (e) => {
  const b = e.currentTarget;
  if (b.dataset.confirm) {
    send({ type: "resetGame" });
    b.dataset.confirm = ""; b.textContent = "Reset board and scores";
    toast("Board and scores reset.");
  } else {
    b.dataset.confirm = "1"; b.textContent = "Tap again to reset everything";
    setTimeout(() => { b.dataset.confirm = ""; b.textContent = "Reset board and scores"; }, 4000);
  }
});

function renderSettings() {
  const s = state.settings;
  const active = document.activeElement;
  if (active !== $("setClue")) $("setClue").value = s.clueSeconds;
  if (active !== $("setAns")) $("setAns").value = s.answerSeconds;
  $("setAuto").checked = s.autoStart;
  $("setWrong").checked = s.wrongLoses;
}
$("settingsForm").addEventListener("change", () =>
  send({
    type: "settings",
    settings: {
      clueSeconds: +$("setClue").value,
      answerSeconds: +$("setAns").value,
      autoStart: $("setAuto").checked,
      wrongLoses: $("setWrong").checked,
    },
  })
);

function renderConnect() {
  const body = $("connectBody");
  if (room === "LOCAL") {
    body.innerHTML = `<p class="hint">Open a second window on this laptop, drag it to the TV screen, and go to:</p>
      <div class="linkbox"><code>${location.origin}/tv?room=LOCAL</code><button class="btn" data-copy="${location.origin}/tv?room=LOCAL">Copy</button>
      <a class="btn primary" href="/tv?room=LOCAL" target="_blank" rel="noopener" style="text-decoration:none">Open TV window</a></div>
      <p class="hint">Both windows must be in the same browser. Keep this window for hosting.</p>
      <button class="btn ghost" data-close>Got it</button>`;
  } else {
    const host = location.host;
    body.innerHTML = `<p class="hint">On the device connected to the TV (the iPad you AirPlay from, or the laptop on HDMI), open this page and type the code:</p>
      <div class="linkbox"><code>${host}/tv</code><span class="room" style="font:900 34px/1 var(--display);color:var(--marigold);letter-spacing:.1em">${room}</span></div>
      <p class="hint">Or send it the direct link:</p>
      <div class="linkbox"><code>${host}/tv?room=${room}</code><button class="btn" data-share="${location.origin}/tv?room=${room}">Share link</button></div>
      <p class="hint">On an iPad: turn on Do Not Disturb so notifications don't show up on the TV, then start AirPlay screen mirroring.</p>
      <button class="btn ghost" data-close>Got it</button>`;
  }
}
$("connectBody").addEventListener("click", async (e) => {
  const t = e.target;
  if (t.dataset.copy) copy(t.dataset.copy, "Link copied.");
  if (t.dataset.share) {
    if (navigator.share) { try { await navigator.share({ url: t.dataset.share }); return; } catch {} }
    copy(t.dataset.share, "Link copied.");
  }
  if (t.hasAttribute("data-close")) $("connect").hidden = true;
});

// ---------------------------------------------------------------- utils
async function copy(text, msg) {
  try { await navigator.clipboard.writeText(text); toast(msg); }
  catch { prompt("Copy this link:", text); }
}
let toastTimer;
function toast(msg, err = false, ms = 3000) {
  const el = $("toast");
  el.textContent = msg;
  el.className = "toast" + (err ? " err" : "");
  el.hidden = false;
  clearTimeout(toastTimer);
  if (ms) toastTimer = setTimeout(hideToast, ms);
}
function hideToast() { $("toast").hidden = true; }
function esc(s) {
  return String(s).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}

boot();
