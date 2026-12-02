import { parseSlidesText, checkGame, blankGame, normalizeGame, createInitialState, formatMoney } from "./core.js";
import { startLocalGame } from "./transport.js";

const $ = (id) => document.getElementById(id);
let game = null;
let importWarnings = [];
let activeCat = 0;
let teams = ["Team 1", "Team 2", "Team 3"];

// ---------------------------------------------------------------- storage
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

function loadGame(g, warnings = []) {
  game = normalizeGame(g);
  importWarnings = warnings;
  activeCat = 0;
  ["stepEdit", "stepTeams", "stepStart"].forEach((id) => ($(id).hidden = false));
  renderEditor();
  saveDraft();
  $("stepEdit").scrollIntoView({ behavior: "smooth" });
}
const saveDraft = () => store.set("qb-draft", game);

// ---------------------------------------------------------------- sources
$("srcSlides").onclick = () => $("fileSlides").click();
$("srcJson").onclick = () => $("fileJson").click();
$("srcPaste").onclick = () => { $("pasteBox").hidden = !$("pasteBox").hidden; $("pasteText").focus(); };
$("srcBlank").onclick = () => loadGame(blankGame());
$("srcSample").onclick = async () => {
  const g = await fetch("/games/friendsgiving.json").then((r) => r.json());
  loadGame(g, checkGame(normalizeGame(g)).map((w) => w));
};
$("fileSlides").onchange = async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  importSlides(await f.text(), f.name.replace(/\.txt$/i, ""));
  e.target.value = "";
};
$("pasteGo").onclick = () => importSlides($("pasteText").value, "");
$("fileJson").onchange = async (e) => {
  const f = e.target.files[0];
  if (!f) return;
  try {
    const g = JSON.parse(await f.text());
    if (!g.categories?.length) throw new Error();
    loadGame(g, checkGame(normalizeGame(g)));
  } catch {
    toast("That file isn't a Quiz Board game.", true);
  }
  e.target.value = "";
};

function importSlides(text, name) {
  const { game: g, warnings } = parseSlidesText(text);
  if (!g) { toast(warnings[0] || "Couldn't read that text.", true, 6000); return; }
  g.title = name.replace(/[_-]+/g, " ").trim() || "Imported game";
  loadGame(g, warnings);
  toast(`Imported ${g.categories.length} categories and ${g.categories.reduce((n, c) => n + c.clues.length, 0)} clues.`);
}

function renderSaved() {
  const saved = store.get("qb-games", {});
  const ids = Object.keys(saved).sort((a, b) => saved[b].savedAt - saved[a].savedAt);
  $("savedWrap").hidden = !ids.length;
  $("savedList").innerHTML = ids
    .map((id) => `<div class="saved-item"><span class="name">${esc(saved[id].game.title)}</span>
      <button class="btn" data-open="${id}">Open</button><button class="btn ghost" data-del="${id}">Delete</button></div>`)
    .join("");
}
$("savedList").onclick = (e) => {
  const saved = store.get("qb-games", {});
  const open = e.target.dataset.open, del = e.target.dataset.del;
  if (open) loadGame(saved[open].game, checkGame(normalizeGame(saved[open].game)));
  if (del) {
    if (e.target.dataset.confirm) { delete saved[del]; store.set("qb-games", saved); renderSaved(); }
    else { e.target.dataset.confirm = "1"; e.target.textContent = "Tap again to delete"; }
  }
};

// ---------------------------------------------------------------- editor
function renderEditor() {
  $("gameTitle").value = game.title;
  renderWarnings();
  renderTabs();
  renderCategory();
}

function renderWarnings() {
  // Import warnings about slide order stay until a new import; content checks are live.
  const live = checkGame(game);
  const orderWarnings = importWarnings.filter((w) => /slide|Found|extra/i.test(w));
  const all = [...orderWarnings, ...live];
  $("warnings").hidden = !all.length;
  $("warnings").innerHTML = all.map((w) => `<li>${esc(w)}</li>`).join("");
}

function renderTabs() {
  const live = checkGame(game).join("\n");
  $("catTabs").innerHTML =
    game.categories
      .map((c, i) => {
        const hasWarn = c.clues.some((cl) => live.includes(`${c.name || "Untitled"} $${cl.value}`));
        return `<button class="cat-tab${hasWarn ? " warn" : ""}" role="tab" aria-selected="${i === activeCat}" data-i="${i}">${esc(c.name || "Untitled")}</button>`;
      })
      .join("") + (game.categories.length < 8 ? `<button class="cat-tab" data-add="1">Add category</button>` : "");
}
$("catTabs").onclick = (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.add) {
    const rows = game.categories[0]?.clues.map((c) => c.value) || [200, 400, 600, 800, 1000];
    game.categories.push({ name: `Category ${game.categories.length + 1}`, clues: rows.map((value) => ({ value, clue: "", answer: "", note: "" })) });
    activeCat = game.categories.length - 1;
  } else activeCat = +b.dataset.i;
  saveDraft();
  renderTabs();
  renderCategory();
};

function renderCategory() {
  const cat = game.categories[activeCat];
  if (!cat) { $("catEditor").innerHTML = ""; return; }
  $("catEditor").innerHTML = `
    <div class="field" style="margin-bottom:6px"><label for="catName">Category name</label>
      <input class="inp" id="catName" data-f="name" value="${esc(cat.name)}"></div>
    ${cat.clues
      .map(
        (cl, r) => `<div class="clue-edit" data-r="${r}">
        <div class="money">${formatMoney(cl.value)}</div>
        <div class="fields">
          <div class="field"><label>Clue</label><textarea class="inp" data-f="clue" rows="2">${esc(cl.clue)}</textarea></div>
          <div class="field"><label>Answer</label><input class="inp" data-f="answer" value="${esc(cl.answer)}"></div>
          <div class="field"><label>Note for the host (optional)</label><input class="inp" data-f="note" value="${esc(cl.note)}"></div>
        </div></div>`
      )
      .join("")}
    ${game.categories.length > 1 ? `<button class="btn ghost" id="removeCat" style="margin-top:10px">Remove this category</button>` : ""}`;
  $("catEditor").querySelectorAll("textarea").forEach(grow);
}
function grow(t) { t.style.height = "auto"; t.style.height = t.scrollHeight + 4 + "px"; }
$("catEditor").addEventListener("input", (e) => {
  const f = e.target.dataset.f;
  if (!f) return;
  if (e.target.tagName === "TEXTAREA") grow(e.target);
  const cat = game.categories[activeCat];
  if (f === "name") cat.name = e.target.value;
  else cat.clues[+e.target.closest(".clue-edit").dataset.r][f] = e.target.value;
  saveDraft();
});
$("catEditor").addEventListener("change", () => { renderWarnings(); renderTabs(); });
$("catEditor").addEventListener("click", (e) => {
  if (e.target.id !== "removeCat") return;
  if (!e.target.dataset.confirm) { e.target.dataset.confirm = "1"; e.target.textContent = "Tap again to remove it"; return; }
  game.categories.splice(activeCat, 1);
  activeCat = Math.max(0, activeCat - 1);
  saveDraft();
  renderEditor();
});
$("gameTitle").oninput = (e) => { game.title = e.target.value; saveDraft(); };

$("saveBtn").onclick = () => {
  const saved = store.get("qb-games", {});
  const id = Object.keys(saved).find((k) => saved[k].game.title === game.title) || `g${Date.now()}`;
  saved[id] = { game, savedAt: Date.now() };
  store.set("qb-games", saved);
  renderSaved();
  toast("Saved on this device.");
};
$("downloadBtn").onclick = () => {
  const blob = new Blob([JSON.stringify(game, null, 2)], { type: "application/json" });
  const a = Object.assign(document.createElement("a"), {
    href: URL.createObjectURL(blob),
    download: `${(game.title || "game").replace(/[^\w\- ]+/g, "").trim() || "game"}.json`,
  });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

// ---------------------------------------------------------------- teams
function renderTeams() {
  $("teamsEdit").innerHTML = teams
    .map((t, i) => `<div class="team-edit"><input class="inp" data-i="${i}" value="${esc(t)}" aria-label="Team ${i + 1} name">
      ${teams.length > 1 ? `<button class="btn ghost" data-rm="${i}" aria-label="Remove ${esc(t)}">Remove</button>` : ""}</div>`)
    .join("");
}
$("teamsEdit").oninput = (e) => { if (e.target.dataset.i) teams[+e.target.dataset.i] = e.target.value; };
$("teamsEdit").onclick = (e) => {
  if (e.target.dataset.rm === undefined) return;
  teams.splice(+e.target.dataset.rm, 1);
  renderTeams();
};
$("addTeam").onclick = () => {
  if (teams.length >= 12) return;
  teams.push(`Team ${teams.length + 1}`);
  renderTeams();
  $("teamsEdit").querySelector(`[data-i="${teams.length - 1}"]`).select();
};

// ---------------------------------------------------------------- start
function payload() {
  return {
    game,
    teams: teams.map((t, i) => t.trim() || `Team ${i + 1}`),
    settings: {
      clueSeconds: +$("clueSecs").value || 0,
      answerSeconds: +$("ansSecs").value || 0,
      autoStart: $("autoStart").checked,
      wrongLoses: $("wrongLoses").checked,
    },
  };
}
$("startOnline").onclick = async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  try {
    const res = await fetch("/api/rooms", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload()) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Couldn't start the game.");
    localStorage.setItem(`qb-host-${data.code}`, data.hostKey);
    location.href = `/host?room=${data.code}&new=1`;
  } catch (err) {
    $("startErr").hidden = false;
    $("startErr").textContent = `${err.message} If there's no internet here, use “Play on this laptop only”.`;
    btn.disabled = false;
  }
};
$("startLocal").onclick = () => {
  startLocalGame(createInitialState(payload()));
  location.href = "/host?room=LOCAL&new=1";
};

// ---------------------------------------------------------------- utils
let toastTimer;
function toast(msg, err = false, ms = 3500) {
  const el = $("toast");
  el.textContent = msg;
  el.className = "toast" + (err ? " err" : "");
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), ms);
}
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}

renderTeams();
renderSaved();
const draft = store.get("qb-draft", null);
if (draft?.categories?.length) {
  game = normalizeGame(draft);
  ["stepEdit", "stepTeams", "stepStart"].forEach((id) => ($(id).hidden = false));
  renderEditor();
}
