const test = require("node:test");
const assert = require("node:assert/strict");
process.env.ACCESS_TOKEN_SECRET = "test-secret";
const mongoose = require("mongoose");
mongoose.set({ autoIndex: false, autoCreate: false }); // there is no database here to wait for
const challengeModel = require("../model/challenge.model");
const { ShopSetting } = require("../model/shopSetting.model");
const lion = require("../game/lion");
const { startRun } = require("./game.service");
const controller = require("../app/controllers/game.controller");
const { createChallenge, readChallenge, isCopy, cleanName, MAX_PER_HOUR, MAX_PRESSES } = require("./challenge.service");

const NOW = Date.parse("2027-02-06T03:00:00Z"), DAY = 86400000;
const TODAY = lion.seedOfDay(NOW);

// A small stand-in for the collection, with the few queries the service makes.
let rows = [];
const fits = (row, query) => Object.entries(query).every(([key, want]) => {
  if (want?.$gt) return row[key] > want.$gt;
  if (want?.$in) return want.$in.some((one) => row[key].includes(one));
  return row[key] === want;
});
challengeModel.findOne = (query) => {
  const found = { sort: () => found, lean: async () => rows.find((row) => fits(row, query)) || null }; // oldest first
  return found;
};
challengeModel.estimatedDocumentCount = async () => rows.length;
challengeModel.findOneAndUpdate = (query, { $set }) => ({ lean: async () => {
  const row = rows.find((one) => fits(one, query));
  return row ? Object.assign(row, $set) : null;
} });
challengeModel.create = async (row) => { rows.push(row); };
test.beforeEach(() => { rows = []; });

// Somebody who aims for the middle with `wait` ticks of thinking; returns the touches.
const climb = (seed, { wait = (jump) => 12 + ((jump * 7) % 9), slack = () => 0 } = {}) => {
  const game = lion.createClimb(seed), presses = [];
  while (!game.over) {
    let input = 0;
    const next = game.tick + 1;
    if (game.mode === "stand" && next - game.standFrom >= wait(game.jump)) input = lion.LEFT;
    else if (game.mode === "charge" && next - game.since >= lion.TAP_TICKS) {
      const reach = lion.reachAt(game, next), { gap } = game.course[game.jump];
      const off = reach - gap - lion.driftAt(lion.targetOf(game), next + lion.flightTicks(reach));
      if (Math.abs(off - slack(game.jump)) <= lion.paceOf(game) / 2 && !lion.wouldHit(game, next)) input = lion.UP;
    } else if (game.mode === "hang" && game.tick % 8 === 0) input = lion.LEFT;
    if (input) presses.push(lion.packInput(next, input));
    lion.step(game, input);
  }
  return { presses, score: game.score, jump: game.jump, ending: game.ending };
};
const good = climb(TODAY);
const share = (change, how) => createChallenge({ seed: TODAY, presses: good.presses, name: "An", skin: "red", ...change }, { address: String(Math.random()), now: NOW, ...how });

test("a shared climb comes back whole, scored by the server", async () => {
  assert.ok(good.jump > 20);
  const { key, expiresAt } = await share({ score: 99999, jump: 48 });
  assert.match(key, /^[A-Za-z0-9_-]{16}$/);
  assert.equal(expiresAt.getTime(), NOW + 14 * DAY);
  const { score, jump, ending, ...rest } = await readChallenge(key, NOW);
  assert.deepEqual([score, jump, ending], [good.score, good.jump, good.ending]);
  assert.deepEqual(rest, { key, rules: lion.RULES, seed: TODAY, presses: good.presses, name: "An", skin: "red", expiresAt });
  assert.equal(lion.replay(rest.seed, rest.presses).score, score);
});

test("a challenge ends after two weeks, and an unknown one is not found", async () => {
  const { key } = await share();
  await readChallenge(key, NOW + 14 * DAY - 1);
  for (const [one, at] of [[key, NOW + 14 * DAY], ["A".repeat(16), NOW], ["short", NOW], [{ $gt: "" }, NOW], [undefined, NOW]]) {
    await assert.rejects(readChallenge(one, at), { statusCode: 404 });
  }
});

test("pressing the button twice makes one challenge", async () => {
  const first = await share(), again = await share({}, { now: NOW + DAY });
  assert.equal(again.key, first.key);
  assert.equal(rows.length, 1);
  assert.notEqual((await share({ name: "Bình" })).key, first.key);
});

test("only real climbs on the posts of today, yesterday or the challenge it answers", async () => {
  const old = lion.seedOfDay(NOW - 5 * DAY), oldClimb = climb(old).presses;
  await share({ seed: lion.seedOfDay(NOW - DAY), presses: climb(lion.seedOfDay(NOW - DAY)).presses });
  await assert.rejects(share({ seed: old, presses: oldClimb }), { statusCode: 400 });
  await assert.rejects(share({ seed: old, presses: oldClimb, from: "A".repeat(16) }), { statusCode: 400 });
  const { key } = await share({ seed: old, presses: oldClimb }, { now: NOW - 5 * DAY });
  await share({ seed: old, presses: oldClimb, name: "Bình", from: key });
  assert.equal(rows.at(-1).from, key);
  await assert.rejects(share({ seed: 12345, from: key }), { statusCode: 400 });
  for (const seed of [undefined, "1", 1.5, { $gt: 0 }]) await assert.rejects(share({ seed }), { statusCode: 400 });
});

test("bad climbs and looks are refused", async () => {
  const long = Array.from({ length: MAX_PRESSES + 1 }, (_, i) => lion.packInput(i + 1, lion.LEFT));
  for (const presses of [undefined, "1", [], [2, 1], [1.5], long]) await assert.rejects(share({ presses }), { statusCode: 400 });
  for (const skin of [undefined, "pink", { $gt: "" }]) await assert.rejects(share({ skin }), { statusCode: 400 });
  assert.equal(rows.length, 0);
});

test("a nickname is short plain text without a phone number", () => {
  assert.equal(cleanName("  Bảo   Ngọc 99 "), "Bảo Ngọc 99");
  assert.equal(cleanName(undefined), "");
  assert.equal(cleanName("Lê-Văn_A'"), "Lê-Văn_A'");
  for (const bad of ["<b>An</b>", "shop.vn", "a/b", "0901234567", "09 01 23 45", "x".repeat(17), 5, {}, "An\u202e", "🦁"]) assert.throws(() => cleanName(bad), { statusCode: 400 }, String(bad));
});

test("one address makes only so many challenges in an hour", async () => {
  for (let i = 0; i < MAX_PER_HOUR; i += 1) await share({ name: `An ${i}` }, { address: "1.2.3.4" });
  await assert.rejects(share({}, { address: "1.2.3.4" }), { statusCode: 429 });
  await share({}, { address: "1.2.3.5" });
  await share({}, { address: "1.2.3.4", now: NOW + 3600001 });
});

test("a copy of a shared climb is known, also with idle touches in it or played a bit later", async () => {
  await share({}, { runId: "mine" });
  const other = { seed: TODAY, runId: "other" };
  assert.equal(await isCopy(other, good.presses), true);
  // sharing it again, by the climber or by somebody else, does not change whose it is
  await share({ name: "Bình" });
  await share({ name: "Hoa" }, { runId: "other" });
  assert.equal(await isCopy({ seed: TODAY, runId: "mine" }, good.presses), false);
  assert.equal(await isCopy(other, good.presses), true);
  // letting go again and again while it only stands there means nothing in the rules
  const taken = new Set(good.presses.map((press) => press >> 2));
  const noisy = [...good.presses];
  const { game, advance } = lion.createReplay(TODAY, good.presses);
  while (!game.over) {
    advance();
    if (game.mode === "stand" && !taken.has(game.tick + 1) && game.tick % 3 === 0) noisy.push(lion.packInput(game.tick + 1, lion.UP));
  }
  noisy.sort((a, b) => a - b);
  assert.ok(noisy.length > good.presses.length + 20);
  assert.equal(lion.replay(TODAY, noisy).score, good.score);
  assert.equal(await isCopy(other, noisy), true);
  // the end played by somebody else
  assert.equal(await isCopy(other, good.presses.slice(0, Math.floor(good.presses.length * 0.7))), true);
});

test("other people's climbs on the same posts are no copies, even by the same kind of player", async () => {
  await share();
  // one jump in six let go a little earlier or later, as no hand can help
  for (let i = 1; i <= 20; i += 1) {
    const { presses } = climb(TODAY, { slack: (jump) => (jump % 6 === i % 6 ? 110 : 0), wait: (jump) => 12 + ((jump * 7 + (jump % 5 === 0 ? i : 0)) % 9) });
    assert.equal(await isCopy({ seed: TODAY, runId: String(i) }, presses), false);
  }
  assert.equal(await isCopy({ seed: TODAY, runId: "x" }, []), false);
});

// ---- through the controller
ShopSetting.findOne = () => ({ lean: async () => null });
const call = async (action, request) => {
  const answer = {};
  await controller[action]({ headers: {}, ip: "9.9.9.9", ...request }, { status: (code) => { answer.code = code; return { json: (body) => { answer.body = body; } }; } });
  return answer;
};
test("a friend's touches give no result to trade for a code or a place on the board", async () => {
  const seed = lion.seedOfDay(), { presses, score } = climb(seed), played = Date.now() - 300000;
  const mine = startRun(played, "lion"), theirs = startRun(played, "lion");
  assert.equal(mine.seed, seed);
  const shared = await call("challenge", { body: { seed, presses, skin: "gold", run: mine.run } });
  assert.equal(shared.code, 200);
  assert.equal((await call("getChallenge", { params: { key: shared.body.key } })).body.score, score);
  const copied = await call("finish", { body: { run: theirs.run, presses } });
  assert.deepEqual([copied.code, copied.body.result], [409, undefined]);
  const own = await call("finish", { body: { run: mine.run, presses } });
  assert.deepEqual([own.code, own.body.score], [200, score]);
});

test("old posts cannot be handed in for points: a run is always signed for the posts of its day", async () => {
  const old = lion.seedOfDay(Date.now() - 3 * DAY), { presses, score } = climb(old);
  const { run, seed } = startRun(Date.now() - 300000, "lion");
  assert.notEqual(seed, old);
  const done = await call("finish", { body: { run, presses, seed: old } });
  assert.notEqual(done.body.score, score);
});
