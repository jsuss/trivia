import { connect } from "./transport.js";
import { formatMoney, isRoomCode, tileKey, currentClue, currentMarks } from "./core.js";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const room = (params.get("room") || "").toUpperCase();

let state = null;
let clockOffset = 0;
let tvs = null;          // connected TV screens (null in laptop-only mode)
let status = "connecting";
let editUsed = false;
let editing = null;      // team id with the name/score editor open
let connectDismissed = false;
let everHadTv = false;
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
  $("room").textContent = room === "LOCAL" ? "Laptop" : room;
  const key = room === "LOCAL" ? null : hostKey();
  if (room !== "LOCAL" && !key) {
    document.querySelector(".host-main").innerHTML =
      `<section class="panel"><h2>This device isn't the host for ${room}</h2><p class="hint">On the device running the game, open Menu → Host from another device, then open that link here.</p><a class="btn primary" href="/" style="text-decoration:none;display:inline-block">Set up a new game</a></section>`;
    return;
  }
  conn = connect({ room, role: "host", hostKey: key, onState, onStatus });
  if (params.get("new") === "1") history.replaceState(null, "", `/host?room=${room}`);
}

// Ignore an accidental double-tap on the same control.
let lastSend = { key: "", at: 0 };
function send(action) {
  const key = JSON.stringify(action);
  const now = performance.now();
  if (key === lastSend.key && now - lastSend.at < 450) return;
  lastSend = { key, at: now };
  if (!conn || !conn.send(action)) toast("Not connected. Reconnecting…", true);
}

function onStatus(s) {
  status = s;
  if (s === "gone") toast("This game has ended or expired. Set up a new one.", true, 0);
  if (s === "online") hideToast();
  renderChip();
}

function onState(next, offset, meta = {}) {
  if (!next) return;
  state = next;
  clockOffset = offset;
  tvs = meta.tvs ?? null;
  if (tvs > 0) everHadTv = true;
  render();
}

// ---------------------------------------------------------------- render
function render() {
  $("title").textContent = state.game.title;
  const showingClue = !!state.current && (state.phase === "clue" || state.phase === "answer");
  $("boardPanel").hidden = showingClue;
  $("nowPanel").hidden = !showingClue;
  $("scoresBtn").textContent = state.phase === "scores" ? "Hide scoreboard on TV" : "Show scoreboard on TV";
  // Setup help shows until a TV joins (or she closes it).
  const needsTv = room !== "LOCAL" && tvs === 0 && !everHadTv;
  if (!connectDismissed && (needsTv || (room === "LOCAL" && state.seq === 0))) { $("connect").hidden = false; renderConnect(); }
  if (tvs > 0 && !$("connect").dataset.manual) $("connect").hidden = true;
  renderChip();
  renderBoard();
  if (showingClue) renderNow();
  renderTeams(showingClue);
  renderSettings();
}

function renderChip() {
  const chip = $("tvChip");
  let text, ok;
  if (status === "gone") { text = "Game ended"; ok = false; }
  else if (status === "reconnecting" || status === "connecting") { text = "Reconnecting…"; ok = false; }
  else if (room === "LOCAL") { text = "Laptop only"; ok = true; }
  else if (tvs > 0) { text = tvs > 1 ? `${tvs} screens on` : "TV connected"; ok = true; }
  else { text = everHadTv ? "TV disconnected" : "No TV yet"; ok = false; }
  $("tvText").textContent = text;
  $("dot").className = "dot" + (ok ? " ok" : "");
  chip.classList.toggle("warn", !ok);
}
$("tvChip").addEventListener("click", () => openConnect());

function renderBoard() {
  const cats = state.game.categories;
  const rows = Math.max(...cats.map((c) => c.clues.length), 1);
  const el = $("miniBoard");
  el.style.setProperty("--cols", cats.length);
  el.classList.toggle("edit-used", editUsed);
  $("editBanner").hidden = !editUsed;
  const html = cats.map((c) => `<div class="mini-cat">${esc(c.name)}</div>`);
  for (let r = 0; r < rows; r++) {
    cats.forEach((cat, c) => {
      const cl = cat.clues[r];
      if (!cl) { html.push("<div></div>"); return; }
      const used = state.used.includes(tileKey(c, r));
      html.push(`<button class="mini-tile${used ? " used" : ""}" data-c="${c}" data-r="${r}" aria-label="${esc(cat.name)} ${cl.value}${used ? ", played" : ""}">${cl.value}</button>`);
    });
  }
  el.innerHTML = html.join("");
}

$("miniBoard").addEventListener("click", (e) => {
  const b = e.target.closest(".mini-tile");
  if (!b) return;
  const c = +b.dataset.c, r = +b.dataset.r;
  if (editUsed) return send({ type: "toggleUsed", c, r });
  if (state.used.includes(tileKey(c, r))) return toast("Already played. Menu → Fix used squares to bring it back.");
  send({ type: "open", c, r });
});
function setEditUsed(on) {
  editUsed = on;
  closeMenu();
  render();
}
$("editUsedBtn").addEventListener("click", () => setEditUsed(true));
$("editDoneBtn").addEventListener("click", () => setEditUsed(false));

function renderNow() {
  const cl = currentClue(state);
  $("nowCat").textContent = cl.category;
  $("nowVal").textContent = formatMoney(cl.value);
  $("nowClue").textContent = cl.clue;
  $("nowAns").textContent = cl.answer || "(no answer entered)";
  $("nowNote").hidden = !cl.note;
  $("nowNote").textContent = cl.note;
  const revealed = state.phase === "answer";
  $("ansLbl").textContent = revealed ? "Answer · showing on TV" : "Answer · only you see this";
  $("revealBtn").textContent = revealed ? "Hide answer" : "Show answer on TV";
  $("revealBtn").className = revealed ? "btn" : "btn primary";
  $("doneBtn").className = revealed ? "btn primary" : "btn";
}

$("revealBtn").addEventListener("click", () => send({ type: state.phase === "answer" ? "hideAnswer" : "reveal" }));
$("doneBtn").addEventListener("click", () => send({ type: "close" }));
$("cancelBtn").addEventListener("click", () => send({ type: "close", markUsed: false }));

function renderTeams(showingClue) {
  const marks = showingClue ? currentMarks(state) : {};
  const someoneCorrect = Object.values(marks).includes("correct");
  const value = showingClue ? currentClue(state).value : 0;
  $("teams").innerHTML = state.teams
    .map((t) => {
      const mark = marks[t.id];
      const open = editing === t.id;
      const judge = showingClue
        ? `<span class="judge-btns">
            <button class="judge good" data-act="correct" aria-pressed="${mark === "correct"}" ${someoneCorrect && mark !== "correct" ? "disabled" : ""}
              aria-label="${esc(t.name)} correct, +${value}" title="${mark === "correct" ? "Tap again to take it back" : `+${formatMoney(value)}`}">✓</button>
            <button class="judge bad" data-act="wrong" aria-pressed="${mark === "wrong"}"
              aria-label="${esc(t.name)} wrong" title="${mark === "wrong" ? "Tap again to take it back" : state.settings.wrongLoses ? `−${formatMoney(value)}` : "Wrong"}">✗</button>
          </span>`
        : "";
      return `<div class="team-row${mark ? " marked-" + mark : ""}" data-id="${t.id}">
        <button class="team-main" data-act="edit" aria-expanded="${open}" aria-label="Edit ${esc(t.name)}">
          <span class="team-name">${esc(t.name)}</span>
          <span class="team-score${t.score < 0 ? " neg" : ""}">${formatMoney(t.score)}</span>
        </button>
        ${judge}
        ${open ? `<div class="team-edit-row">
          <input class="inp" type="text" value="${esc(t.name)}" data-field="name" aria-label="Team name">
          <input class="inp" type="number" inputmode="numeric" value="${t.score}" data-field="score" aria-label="Score">
          <button class="btn small" data-act="save">Save</button>
          <button class="link-btn danger" data-act="remove">Remove team</button></div>` : ""}
      </div>`;
    })
    .join("");
  $("undoBtn").disabled = !state.history.length;
}

$("teams").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-act]");
  if (!btn || btn.disabled) return;
  const row = btn.closest(".team-row");
  const teamId = row.dataset.id;
  const t = state.teams.find((x) => x.id === teamId);
  const act = btn.dataset.act;
  if (act === "correct" || act === "wrong") send({ type: act, teamId });
  if (act === "edit") { editing = editing === teamId ? null : teamId; render(); }
  if (act === "save") {
    const name = row.querySelector('[data-field="name"]').value.trim();
    const score = row.querySelector('[data-field="score"]').value;
    if (name && name !== t.name) send({ type: "renameTeam", teamId, name });
    if (score !== "" && Number(score) !== t.score) send({ type: "setScore", teamId, score: Number(score) });
    editing = null;
    render();
  }
  if (act === "remove") {
    if (btn.dataset.confirm) { send({ type: "removeTeam", teamId }); editing = null; }
    else { btn.dataset.confirm = "1"; btn.textContent = `Tap again to remove ${t.name}`; }
  }
});
$("undoBtn").addEventListener("click", () => {
  const last = state.history[state.history.length - 1];
  const t = last && state.teams.find((x) => x.id === last.teamId);
  send({ type: "undo" });
  if (t) toast(last.delta ? `Undid ${last.delta > 0 ? "+" : "−"}$${Math.abs(last.delta).toLocaleString("en-US")} for ${t.name}` : `Undid ${t.name}'s mark`);
});

// ---------------------------------------------------------------- timer
$("tToggle").addEventListener("click", () => {
  const t = state.timer;
  if (t.endsAt) send({ type: "timerPause" });
  else if (t.remaining != null) send({ type: "timerResume" });
  else send({ type: "timerStart", label: "clue" });
});
$("tRestart").addEventListener("click", () => send({ type: "timerStart", label: "clue" }));

function tick() {
  requestAnimationFrame(tick);
  if (!state || $("nowPanel").hidden) return;
  const t = state.timer;
  const hasTimer = state.settings.clueSeconds > 0;
  $("timerBox").hidden = !hasTimer;
  if (!hasTimer) return;
  const running = !!t.endsAt;
  const paused = t.remaining != null;
  const left = running ? Math.max(0, t.endsAt - (Date.now() + clockOffset)) : paused ? t.remaining : null;
  const el = $("bigTime");
  const txt = left == null ? "–" : String(Math.ceil(left / 1000));
  if (el.textContent !== txt) el.textContent = txt;
  el.className = "big-time" + (left === 0 ? " done" : left != null && left <= 3000 ? " low" : "");
  const label = running ? "Pause" : paused ? "Resume" : "Start";
  if ($("tToggle").textContent !== label) $("tToggle").textContent = label;
  $("tRestart").hidden = !running && !paused;
}
requestAnimationFrame(tick);

// ---------------------------------------------------------------- menu
function closeMenu() {
  $("menu").hidden = true;
  $("menuBtn").setAttribute("aria-expanded", "false");
  $("menuBtn").textContent = "Menu";
}
$("menuBtn").addEventListener("click", () => {
  if (!$("menu").hidden) return closeMenu();
  $("menu").hidden = false;
  $("menuBtn").setAttribute("aria-expanded", "true");
  $("menuBtn").textContent = "Close";
  scrollTo({ top: 0, behavior: "smooth" });
});
$("scoresBtn").addEventListener("click", () => { send({ type: state.phase === "scores" ? "hideScores" : "showScores" }); closeMenu(); });
$("addTeamBtn").addEventListener("click", () => { send({ type: "addTeam" }); closeMenu(); toast("Team added. Tap its name to rename it."); });
function openConnect() {
  connectDismissed = false;
  $("connect").dataset.manual = "1";
  $("connect").hidden = false;
  renderConnect();
  closeMenu();
  $("connect").scrollIntoView({ behavior: "smooth", block: "nearest" });
}
$("tvHelpBtn").addEventListener("click", openConnect);
$("handoffBtn").addEventListener("click", async () => {
  if (room === "LOCAL") return toast("Laptop-only games can't move to another device.", true);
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
    closeMenu();
    toast("Board and scores reset.");
  } else {
    b.dataset.confirm = "1"; b.textContent = "Tap again to reset everything";
    setTimeout(() => { b.dataset.confirm = ""; b.textContent = "Reset board and scores"; }, 4000);
  }
});

function renderSettings() {
  const s = state.settings;
  if (document.activeElement !== $("setClue")) $("setClue").value = s.clueSeconds;
  $("setAuto").checked = s.autoStart;
  $("setWrong").checked = s.wrongLoses;
}
$("settingsForm").addEventListener("change", () =>
  send({
    type: "settings",
    settings: { clueSeconds: +$("setClue").value, autoStart: $("setAuto").checked, wrongLoses: $("setWrong").checked },
  })
);

function renderConnect() {
  const body = $("connectBody");
  if (body.dataset.for === room) return;
  body.dataset.for = room;
  if (room === "LOCAL") {
    body.innerHTML = `<p class="hint">Open a second window in this browser, drag it onto the TV, and go to <code>${location.host}/tv?room=LOCAL</code>.</p>
      <div class="actions"><a class="btn primary" href="/tv?room=LOCAL" target="_blank" rel="noopener" style="text-decoration:none;text-align:center">Open TV window</a>
      <button class="btn ghost" data-close>Done</button></div>`;
  } else {
    body.innerHTML = `<p class="hint">On the device showing the TV (the iPad you AirPlay from, or a laptop on HDMI), go to <code>${location.host}/tv</code> and enter</p>
      <div class="big-code">${room}</div>
      <p class="hint">Turn on Do Not Disturb on that iPad so notifications don't show up on the TV. This box closes once the TV connects.</p>
      <div class="actions"><button class="btn" data-share="${location.origin}/tv?room=${room}">Send TV link</button>
      <button class="btn ghost" data-close>Hide</button></div>`;
  }
}
$("connectBody").addEventListener("click", async (e) => {
  const t = e.target;
  if (t.dataset.share) {
    if (navigator.share) { try { await navigator.share({ url: t.dataset.share }); return; } catch {} }
    copy(t.dataset.share, "TV link copied.");
  }
  if (t.hasAttribute("data-close")) {
    connectDismissed = true;
    delete $("connect").dataset.manual;
    $("connect").hidden = true;
  }
});

// ---------------------------------------------------------------- utils
async function copy(text, msg) {
  try { await navigator.clipboard.writeText(text); toast(msg); }
  catch { toast(text, false, 8000); }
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
