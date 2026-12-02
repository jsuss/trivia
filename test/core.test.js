import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseSlidesText, createInitialState, reduce, publicView, currentMarks } from "../public/js/core.js";

const txt = readFileSync(process.env.DECK || "test/fixtures/friendsgiving.txt", "utf8");

test("parses the Friendsgiving Slides export", () => {
  const { game, warnings } = parseSlidesText(txt);
  assert.equal(game.categories.length, 6);
  assert.deepEqual(game.categories.map((c) => c.clues.length), [5, 5, 5, 5, 5, 5]);
  assert.equal(game.categories[0].name, "Turkey TV");
  assert.equal(game.categories[2].name, "Thanksgiving History");
  assert.equal(game.categories[0].clues[4].clue.split("\n").length, 2);
  const parade = game.categories[1].clues[1];
  assert.equal(parade.answer, "1942 - 1944");
  assert.match(parade.note, /WWII/);
  assert.equal(game.categories[5].clues[4].answer, "The National Dog Show");
  assert.equal(game.categories[0].clues[1].answer, "Paul Blart: Mall Cop");
  assert.ok(warnings.some((w) => /Same answer/.test(w)));
  assert.ok(!warnings.some((w) => /out of order|Found/.test(w)), warnings.join("\n"));
});

test("row-wise board layout", () => {
  const t = "A\nB\n$100\n$100\n$200\n$200\n\nq1\n$100\n\na1\n\nq2\n\na2\n\nq3\n\na3\n\nq4\n\na4";
  const { game } = parseSlidesText(t);
  assert.deepEqual(game.categories.map((c) => c.name), ["A", "B"]);
  assert.equal(game.categories[1].clues[1].answer, "a4");
  assert.equal(game.categories[1].clues[1].value, 200);
});

test("scoring, undo and timer", () => {
  const { game } = parseSlidesText(txt);
  let s = createInitialState({ game, teams: ["A", "B"] });
  s = reduce(s, { type: "open", c: 0, r: 1 }, 1000);
  assert.equal(s.phase, "clue");
  assert.equal(s.timer.endsAt, 1000 + 15000);
  const [a, b] = s.teams;
  s = reduce(s, { type: "wrong", teamId: b.id }, 2000);
  s = reduce(s, { type: "correct", teamId: a.id }, 3000);
  assert.equal(s.teams[0].score, 400);
  assert.equal(s.teams[1].score, -400);
  assert.equal(s.phase, "answer");
  s = reduce(s, { type: "undo" }, 4000);
  assert.equal(s.teams[0].score, 0);
  s = reduce(s, { type: "close" }, 5000);
  assert.deepEqual(s.used, ["0-1"]);
  s = reduce(s, { type: "open", c: 1, r: 0 }, 6000);
  s = reduce(s, { type: "timerPause" }, 8000);
  assert.equal(s.timer.remaining, 13000);
  s = reduce(s, { type: "timerResume" }, 20000);
  assert.equal(s.timer.endsAt, 33000);
  const before = s;
  assert.equal(reduce(s, { type: "bogus" }), before);
});

test("TV never sees unrevealed answers", () => {
  const { game } = parseSlidesText(txt);
  let s = createInitialState({ game });
  s = reduce(s, { type: "open", c: 0, r: 0 });
  let v = publicView(s);
  const text = JSON.stringify(v.game);
  assert.ok(!text.includes("Paul Blart"));
  assert.equal(v.game.categories[0].clues[0].answer, "");
  assert.ok(v.game.categories[0].clues[0].clue.length > 0);
  s = reduce(s, { type: "reveal" });
  v = publicView(s);
  assert.equal(v.game.categories[0].clues[0].answer, "A Charlie Brown Thanksgiving");
});

test("tapping ✓ repeatedly scores a clue only once", () => {
  const { game } = parseSlidesText(txt);
  let s = createInitialState({ game, teams: ["A", "B", "C"] });
  const [a, b, c] = s.teams.map((t) => t.id);
  s = reduce(s, { type: "open", c: 0, r: 0 });
  s = reduce(s, { type: "correct", teamId: a });
  const after1 = s;
  s = reduce(s, { type: "hideAnswer" });
  assert.equal(reduce(reduce(s, { type: "correct", teamId: b }), { type: "correct", teamId: b }).teams[1].score, 0, "second team can't also be correct");
  s = after1;
  for (let i = 0; i < 5; i++) s = reduce(s, { type: "correct", teamId: a });
  // odd number of extra taps → toggled off, even → on; 1 + 5 = 6 taps → off
  assert.equal(s.teams[0].score, 0);
  s = reduce(s, { type: "correct", teamId: a });
  assert.equal(s.teams[0].score, 200);
  assert.deepEqual(currentMarks(s), { [a]: "correct" });
});

test("wrong marks: once per team, swap to correct, toggle off", () => {
  const { game } = parseSlidesText(txt);
  let s = createInitialState({ game, teams: ["A", "B"] });
  const [a, b] = s.teams.map((t) => t.id);
  s = reduce(s, { type: "open", c: 1, r: 2 }); // $600
  s = reduce(s, { type: "wrong", teamId: a });
  s = reduce(s, { type: "wrong", teamId: b });
  assert.deepEqual(s.teams.map((t) => t.score), [-600, -600]);
  s = reduce(s, { type: "wrong", teamId: b }); // take it back
  assert.equal(s.teams[1].score, 0);
  s = reduce(s, { type: "correct", teamId: a }); // swap wrong → correct
  assert.equal(s.teams[0].score, 600);
  assert.equal(s.history.length, 1);
  s = reduce(s, { type: "undo" });
  assert.equal(s.teams[0].score, 0);
  assert.deepEqual(currentMarks(s), {});
  // marks belong to their clue: a new clue starts clean
  s = reduce(s, { type: "correct", teamId: a });
  s = reduce(s, { type: "close" });
  s = reduce(s, { type: "open", c: 1, r: 3 });
  assert.deepEqual(currentMarks(s), {});
  s = reduce(s, { type: "correct", teamId: a });
  assert.equal(s.teams[0].score, 1400);
});

test("wrong with no penalty still records the mark", () => {
  const { game } = parseSlidesText(txt);
  let s = createInitialState({ game, teams: ["A"], settings: { wrongLoses: false } });
  const [a] = s.teams.map((t) => t.id);
  s = reduce(s, { type: "open", c: 0, r: 0 });
  s = reduce(s, { type: "wrong", teamId: a });
  s = reduce(s, { type: "wrong", teamId: a });
  s = reduce(s, { type: "wrong", teamId: a });
  assert.equal(s.teams[0].score, 0);
  assert.deepEqual(currentMarks(s), { [a]: "wrong" });
});
