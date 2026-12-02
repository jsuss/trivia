// Shared game logic. Used by the browser (host, TV, local mode) and by the
// Cloudflare Durable Object, so both sides always agree on the rules.

export const DEFAULT_SETTINGS = {
  clueSeconds: 15,      // countdown when a clue opens (0 = no timer)
  answerSeconds: 5,     // short timer after a team is called on
  autoStart: true,      // start the clue timer as soon as a clue opens
  wrongLoses: true,     // ✗ subtracts the clue value
};

const clone = (x) => JSON.parse(JSON.stringify(x));
export const tileKey = (c, r) => `${c}-${r}`;
let idCounter = 0;
const newId = () => `t${Date.now().toString(36)}${(idCounter++).toString(36)}`;

export function createInitialState({ game, teams, settings }) {
  return {
    v: 1,
    seq: 0,
    game: normalizeGame(game),
    teams: (teams && teams.length ? teams : ["Team 1", "Team 2", "Team 3"]).map((t) => ({
      id: newId(),
      name: typeof t === "string" ? t : t.name,
      score: 0,
    })),
    settings: { ...DEFAULT_SETTINGS, ...(settings || {}) },
    used: [],
    phase: "board", // board | clue | answer | scores
    prevPhase: null,
    current: null,  // { c, r }
    timer: { label: null, duration: 0, endsAt: null, remaining: null },
    history: [],    // score changes for undo
  };
}

export function normalizeGame(game) {
  const g = clone(game || {});
  return {
    title: String(g.title || "Game night").slice(0, 120),
    categories: (g.categories || []).map((cat) => ({
      name: String(cat.name || "").slice(0, 80),
      clues: (cat.clues || []).map((cl) => ({
        value: Number(cl.value) || 0,
        clue: String(cl.clue || "").slice(0, 1000),
        answer: String(cl.answer || "").slice(0, 400),
        note: cl.note ? String(cl.note).slice(0, 400) : "",
      })),
    })),
  };
}

// { teamId: "correct" | "wrong" } for the clue that's open now.
export function currentMarks(state) {
  if (!state.current) return {};
  const key = tileKey(state.current.c, state.current.r);
  const out = {};
  for (const h of state.history) if (h.clue === key && h.kind) out[h.teamId] = h.kind;
  return out;
}

export function currentClue(state) {
  if (!state.current) return null;
  const cat = state.game.categories[state.current.c];
  return cat ? { category: cat.name, ...cat.clues[state.current.r] } : null;
}

function startTimer(s, seconds, label, now) {
  if (!seconds || seconds <= 0) { stopTimer(s); return; }
  s.timer = { label, duration: seconds * 1000, endsAt: now + seconds * 1000, remaining: null };
}
function stopTimer(s) {
  s.timer = { label: null, duration: 0, endsAt: null, remaining: null };
}

// Pure-ish reducer: returns a new state. `now` is the authoritative clock (ms).
export function reduce(prev, action, now = Date.now()) {
  const s = clone(prev);
  const a = action || {};
  const clueValue = () => {
    const cl = currentClue(s);
    return cl ? cl.value : 0;
  };
  const team = (id) => s.teams.find((t) => t.id === id);

  switch (a.type) {
    case "open": {
      const cat = s.game.categories[a.c];
      if (!cat || !cat.clues[a.r]) return prev;
      s.current = { c: a.c, r: a.r };
      s.phase = "clue";
      if (s.settings.autoStart) startTimer(s, s.settings.clueSeconds, "clue", now);
      else stopTimer(s);
      break;
    }
    case "reveal":
      if (!s.current) return prev;
      s.phase = "answer";
      stopTimer(s);
      break;
    case "hideAnswer":
      if (!s.current) return prev;
      s.phase = "clue";
      break;
    case "close": {
      if (s.current && a.markUsed !== false) {
        const k = tileKey(s.current.c, s.current.r);
        if (!s.used.includes(k)) s.used.push(k);
      }
      s.current = null;
      s.phase = "board";
      stopTimer(s);
      break;
    }
    case "toggleUsed": {
      const k = tileKey(a.c, a.r);
      s.used = s.used.includes(k) ? s.used.filter((x) => x !== k) : [...s.used, k];
      break;
    }
    case "correct":
    case "wrong": {
      // Each team gets at most one mark per clue. Tapping the same mark again
      // takes it back; tapping the other one swaps it. Only one team can be
      // correct on a clue.
      const t = team(a.teamId);
      if (!t || !s.current) return prev;
      const key = tileKey(s.current.c, s.current.r);
      const idx = s.history.findIndex((h) => h.clue === key && h.teamId === t.id);
      const existing = idx >= 0 ? s.history[idx] : null;
      if (existing) {
        t.score -= existing.delta;
        s.history.splice(idx, 1);
        if (existing.kind === a.type) break; // toggled off
      }
      if (a.type === "correct" && s.history.some((h) => h.clue === key && h.kind === "correct")) return prev;
      const v = clueValue();
      const delta = a.type === "correct" ? v : s.settings.wrongLoses ? -v : 0;
      t.score += delta;
      s.history.push({ teamId: t.id, delta, at: now, clue: key, kind: a.type });
      s.lastMark = { kind: a.type, n: (prev.lastMark?.n || 0) + 1 };
      if (a.type === "correct") { s.phase = "answer"; stopTimer(s); }
      break;
    }
    case "adjust": {
      const t = team(a.teamId);
      const delta = Math.round(Number(a.delta) || 0);
      if (!t || !delta) return prev;
      t.score += delta;
      s.history.push({ teamId: t.id, delta, at: now });
      break;
    }
    case "setScore": {
      const t = team(a.teamId);
      const target = Math.round(Number(a.score));
      if (!t || !Number.isFinite(target) || target === t.score) return prev;
      s.history.push({ teamId: t.id, delta: target - t.score, at: now });
      t.score = target;
      break;
    }
    case "undo": {
      const last = s.history.pop();
      if (!last) return prev;
      const t = team(last.teamId);
      if (t) t.score -= last.delta;
      break;
    }
    case "renameTeam": {
      const t = team(a.teamId);
      if (!t) return prev;
      t.name = String(a.name || "").slice(0, 40) || t.name;
      break;
    }
    case "addTeam":
      if (s.teams.length >= 12) return prev;
      s.teams.push({ id: newId(), name: String(a.name || `Team ${s.teams.length + 1}`).slice(0, 40), score: 0 });
      break;
    case "removeTeam":
      if (s.teams.length <= 1) return prev;
      s.teams = s.teams.filter((t) => t.id !== a.teamId);
      s.history = s.history.filter((h) => h.teamId !== a.teamId);
      break;
    case "timerStart": {
      const secs = a.label === "answer" ? s.settings.answerSeconds : (a.seconds ?? s.settings.clueSeconds);
      startTimer(s, secs, a.label || "clue", now);
      break;
    }
    case "timerPause":
      if (!s.timer.endsAt) return prev;
      s.timer.remaining = Math.max(0, s.timer.endsAt - now);
      s.timer.endsAt = null;
      break;
    case "timerResume":
      if (s.timer.remaining == null) return prev;
      s.timer.endsAt = now + s.timer.remaining;
      s.timer.remaining = null;
      break;
    case "timerAdd": {
      const ms = (Number(a.seconds) || 5) * 1000;
      if (s.timer.endsAt) {
        s.timer.endsAt = Math.max(s.timer.endsAt, now) + ms;
        s.timer.duration += ms;
      } else if (s.timer.remaining != null) {
        s.timer.remaining += ms;
        s.timer.duration += ms;
      } else return prev;
      break;
    }
    case "timerStop":
      stopTimer(s);
      break;
    case "showScores":
      if (s.phase === "scores") return prev;
      s.prevPhase = s.phase;
      s.phase = "scores";
      stopTimer(s);
      break;
    case "hideScores":
      if (s.phase !== "scores") return prev;
      s.phase = s.current ? (s.prevPhase === "answer" ? "answer" : "clue") : "board";
      s.prevPhase = null;
      break;
    case "settings":
      s.settings = { ...s.settings, ...pickSettings(a.settings) };
      break;
    case "resetGame":
      s.used = [];
      s.current = null;
      s.phase = "board";
      s.history = [];
      s.teams.forEach((t) => (t.score = 0));
      stopTimer(s);
      break;
    default:
      return prev;
  }
  s.seq = (prev.seq || 0) + 1;
  return s;
}

function pickSettings(x = {}) {
  const out = {};
  if ("clueSeconds" in x) out.clueSeconds = clampInt(x.clueSeconds, 0, 120);
  if ("answerSeconds" in x) out.answerSeconds = clampInt(x.answerSeconds, 0, 60);
  if ("autoStart" in x) out.autoStart = !!x.autoStart;
  if ("wrongLoses" in x) out.wrongLoses = !!x.wrongLoses;
  return out;
}
const clampInt = (n, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(n) || 0)));

// What the TV is allowed to see: no answers or host notes until revealed.
export function publicView(state) {
  const s = clone(state);
  s.game.categories.forEach((cat, c) =>
    cat.clues.forEach((cl, r) => {
      const isCurrent = s.current && s.current.c === c && s.current.r === r;
      if (!(isCurrent && (s.phase === "answer" || s.prevPhase === "answer"))) cl.answer = "";
      cl.note = "";
      if (!isCurrent) cl.clue = "";
    })
  );
  s.history = [];
  return s;
}
// Note: the TV keeps `lastMark` so it can play the right sound for new marks only.

// ---------------------------------------------------------------------------
// Import: Google Slides "File → Download → Plain text (.txt)"
// Expected deck shape: one board slide (categories + dollar values), then for
// every clue a clue slide and an answer slide, in category order.
// ---------------------------------------------------------------------------
const MONEY = /^\$\s?[\d,]+$/;
const NAV = /^(main board|back to board|back|board|home|return( to board)?)$/i;

export function parseSlidesText(text) {
  const warnings = [];
  const lines = String(text || "").replace(/\r/g, "").split("\n").map((l) => l.trim());
  const blocks = [];
  let cur = [];
  for (const l of lines) {
    if (!l) { if (cur.length) { blocks.push(cur); cur = []; } }
    else cur.push(l);
  }
  if (cur.length) blocks.push(cur);
  if (!blocks.length) return { game: null, warnings: ["The file is empty."] };

  // Board slide
  const board = blocks.shift();
  const money = (l) => MONEY.test(l);
  const toNum = (l) => Number(l.replace(/[^\d]/g, ""));
  let categories = [];
  let values = [];
  const firstMoney = board.findIndex(money);
  if (firstMoney === -1) return { game: null, warnings: ["Couldn't find the board slide (no dollar values on the first slide)."] };
  const nonMoneyAfter = board.slice(firstMoney).some((l) => !money(l));
  if (!nonMoneyAfter) {
    // Row-wise: every category first, then all the values
    categories = board.slice(0, firstMoney);
    const all = board.slice(firstMoney).map(toNum);
    const rows = Math.max(1, Math.floor(all.length / Math.max(1, categories.length)));
    values = [...new Set(all)].sort((a, b) => a - b).slice(0, rows);
    if (values.length < rows) values = Array.from({ length: rows }, (_, i) => (i + 1) * 200);
  } else {
    // Column-wise: Category, $200, $400 ... Category, $200 ...
    let name = [];
    let colVals = [];
    const flush = () => {
      if (name.length) { categories.push(name.join(" ")); if (!values.length) values = colVals; }
      name = []; colVals = [];
    };
    for (const l of board) {
      if (money(l)) colVals.push(toNum(l));
      else { if (colVals.length) flush(); name.push(l); }
    }
    flush();
  }
  const rows = values.length;
  if (!categories.length || !rows) return { game: null, warnings: ["Couldn't read categories from the board slide."] };

  // Clue/answer slides
  const strip = (b) => {
    let value = null;
    const text = [];
    for (const l of b) {
      if (NAV.test(l)) continue;
      if (money(l)) { value = toNum(l); continue; }
      text.push(l);
    }
    return { value, text };
  };
  const slides = blocks.map(strip).filter((s) => s.text.length);
  const expected = categories.length * rows;
  const pairs = [];
  for (let i = 0; i + 1 < slides.length && pairs.length < expected; i += 2) pairs.push([slides[i], slides[i + 1]]);
  if (pairs.length < expected) warnings.push(`Found ${pairs.length} of ${expected} clues. Fill in the empty ones below.`);
  const extra = slides.length - pairs.length * 2;
  if (extra > 0) warnings.push(`${extra} extra slide(s) at the end weren't imported.`);

  const game = { title: "", categories: [] };
  categories.forEach((name, c) => {
    const clues = [];
    for (let r = 0; r < rows; r++) {
      const pair = pairs[c * rows + r];
      const value = values[r];
      if (!pair) { clues.push({ value, clue: "", answer: "", note: "" }); continue; }
      const [q, a] = pair;
      if ((q.value && q.value !== value) || (a.value && a.value !== value)) {
        warnings.push(`${name} $${value}: the slide says $${q.value || a.value}. Clues may be out of order from here; check this category.`);
      }
      let answer = a.text.join(" ");
      let note = "";
      const m = answer.match(/^(.+?)\s*\(([^()]+)\)\s*$/);
      if (m) { answer = m[1].trim(); note = m[2].trim(); }
      clues.push({ value, clue: q.text.join("\n"), answer: answer.replace(/\.\s*$/, ""), note });
    }
    game.categories.push({ name, clues });
  });
  warnings.push(...checkGame(game));
  return { game, warnings };
}

// Friendly checks shown before starting a game.
export function checkGame(game) {
  const out = [];
  const seen = new Map();
  game.categories.forEach((cat) => {
    if (!cat.name.trim()) out.push("A category has no name.");
    cat.clues.forEach((cl) => {
      const where = `${cat.name || "Untitled"} $${cl.value}`;
      if (!cl.clue.trim()) out.push(`${where} has no clue.`);
      else if (!cl.answer.trim()) out.push(`${where} has no answer.`);
      const k = cl.answer.trim().toLowerCase().replace(/^the\s+/, "");
      if (k) seen.set(k, [...(seen.get(k) || []), where]);
    });
  });
  for (const [, wheres] of seen) if (wheres.length > 1) out.push(`Same answer in ${wheres.join(" and ")}.`);
  return out;
}

export function blankGame(cols = 6, rows = 5) {
  return {
    title: "New game",
    categories: Array.from({ length: cols }, (_, c) => ({
      name: `Category ${c + 1}`,
      clues: Array.from({ length: rows }, (_, r) => ({ value: (r + 1) * 200, clue: "", answer: "", note: "" })),
    })),
  };
}

export const ROOM_ALPHABET = "BCDFGHJKLMNPQRSTVWXZ"; // no vowels: no accidental words
export const isRoomCode = (c) => /^[BCDFGHJKLMNPQRSTVWXZ]{4}$/.test(c) || c === "LOCAL";

export function formatMoney(n) {
  const sign = n < 0 ? "−" : "";
  return `${sign}$${Math.abs(n).toLocaleString("en-US")}`;
}
