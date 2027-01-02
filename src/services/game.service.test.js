const test = require("node:test");
const assert = require("node:assert/strict");
process.env.ACCESS_TOKEN_SECRET = "test-secret";
const { checkConfig, DEFAULT_CONFIG, startRun, finishRun, readResult } = require("./game.service");
const { discountFor, weekKey, weekStart, orderKey, isForOrder, newCode, findByCode } = require("./voucher.service");
const voucherModel = require("../model/voucher.model");
const { signQuote, readQuote } = require("./delivery.service");
const { replay, MAX_TICKS } = require("../game/engine");
const night = require("../game/night");
const lion = require("../game/lion");

test("the rules give the same runs as the web copy", () => {
  // The same expected runs are in src/utils/game/engine.test.js of the web repository.
  const every = (n) => Array.from({ length: 200 }, (_, i) => (i + 1) * n);
  assert.deepEqual([replay(1, []), replay(2027, every(47)), replay(99, every(61)), replay(5, every(33))], require("../game/expected-runs.json"));
  const { seed, presses, ...result } = require("../game/expected-long-run.json"); // a good player, with everything in it
  assert.deepEqual(replay(seed, presses), result);
});

test("the night shift gives the same shifts as the web copy", () => {
  // The same file is src/utils/night/expected-shifts.json in the web repository.
  for (const { seed, presses, ...result } of require("../game/expected-shifts.json")) assert.deepEqual(night.replay(seed, presses), result);
});

test("the lion gives the same climbs as the web copy", () => {
  // The same file is src/utils/lion/expected-climbs.json in the web repository.
  for (const { seed, presses, ...result } of require("../game/expected-climbs.json")) {
    assert.equal(lion.isPressList(presses), true);
    assert.deepEqual(lion.replay(seed, presses), result);
  }
});

test("everybody climbs the same posts on one day, and other posts on the next", () => {
  const morning = Date.parse("2027-02-06T01:00:00Z"); // 08:00 in Vietnam
  const { run, seed } = startRun(morning, "lion");
  assert.equal(startRun(morning + 15 * 3600000, "lion").seed, seed); // 23:00
  assert.notEqual(startRun(morning + 16 * 3600000, "lion").seed, seed); // midnight
  assert.throws(() => finishRun({ run, presses: [] }, morning + 500), { statusCode: 400 });
  const { result, score } = finishRun({ run, presses: [] }, morning + (lion.MAX_TICKS / 60) * 1000);
  assert.equal(score, 0);
  assert.equal(readResult(result).game, "lion");
});

test("each run is scored by the rules of its own game", () => {
  const now = 1_800_000_000_000;
  const { run, seed } = startRun(now, "night");
  const { score, ticks } = night.replay(seed, []);
  assert.throws(() => finishRun({ run, presses: [] }, now + 500), { statusCode: 400 });
  const { result, ...done } = finishRun({ run, presses: [] }, now + (ticks / 60) * 1000);
  assert.deepEqual(done, { score });
  assert.equal(readResult(result).game, "night");
  for (const unknown of [undefined, "chess", "constructor", { $gt: "" }]) {
    const other = startRun(now, unknown);
    assert.equal(readResult(finishRun({ run: other.run, presses: [] }, now + 9e5).result).game, "runner");
  }
});

test("a run is scored on the server and cannot be sent before it was played", () => {
  const now = 1_800_000_000_000;
  const { run, seed } = startRun(now);
  const { ticks, score } = replay(seed, []);
  assert.throws(() => finishRun({ run, presses: [] }, now + 500), { statusCode: 400 });
  const done = finishRun({ run, presses: [], score: 99999 }, now + (ticks / 60) * 1000);
  assert.equal(done.score, score);
  assert.equal(readResult(done.result).score, score);
});

test("forged runs, results and press lists are refused", () => {
  const { run } = startRun();
  assert.throws(() => finishRun({ run: `${run}x`, presses: [] }), { statusCode: 400 });
  assert.throws(() => readResult(run), { statusCode: 400 }); // a run is not a result
  for (const presses of [undefined, "1", [2, 1], [1, 1], [0], [1.5], [MAX_TICKS + 1]]) {
    assert.throws(() => finishRun({ run, presses }, Date.now() + 9e6), { statusCode: 400 });
  }
});

test("the default settings are valid and give nothing away", () => {
  assert.equal(DEFAULT_CONFIG.rewardsEnabled, false);
  assert.equal(checkConfig(DEFAULT_CONFIG).error, undefined);
});

test("bad settings are refused", () => {
  const withTiers = (tiers) => checkConfig({ ...DEFAULT_CONFIG, tiers });
  const ship = { score: 500, type: "SHIPPING", amount: 20000 };
  assert.ok(checkConfig(undefined).error);
  assert.ok(checkConfig({ ...DEFAULT_CONFIG, theme: "easter" }).error);
  assert.ok(checkConfig({ ...DEFAULT_CONFIG, weeklyLimit: -1 }).error);
  assert.ok(checkConfig({ ...DEFAULT_CONFIG, voucherDays: 0 }).error);
  assert.ok(withTiers([]).error);
  assert.ok(withTiers([ship, ship]).error);
  assert.ok(withTiers([{ ...ship, amount: 0 }]).error);
  assert.ok(withTiers([{ score: 1, type: "BILL", percent: 100 }]).error);
  assert.ok(withTiers([{ score: 1, type: "FREE" }]).error);
  assert.ok(withTiers([{ ...ship, categories: [{ $gt: "" }] }]).error);
});

test("the lion dance is the game of a shop that has not chosen one", () => {
  assert.equal(DEFAULT_CONFIG.theme, "lion");
});

test("the shop can choose the night shift and turn the extra voucher for orders off", () => {
  assert.equal(checkConfig({ ...DEFAULT_CONFIG, theme: "night" }).config.theme, "night");
  assert.equal(checkConfig({ ...DEFAULT_CONFIG, orderBonus: false }).config.orderBonus, false);
  assert.ok(checkConfig({ ...DEFAULT_CONFIG, orderBonus: "no" }).error);
  const { orderBonus, ...older } = DEFAULT_CONFIG;
  assert.equal(checkConfig(older).config.orderBonus, orderBonus);
});

test("the look of the game is kept, and an older page that does not send one gets the default", () => {
  assert.equal(checkConfig({ ...DEFAULT_CONFIG, theme: "season" }).config.theme, "season");
  const { theme, ...older } = DEFAULT_CONFIG;
  assert.equal(checkConfig(older).config.theme, theme);
});

const glass = { price: 100000, quantity: 1, category: "glass" };
const bottle = { price: 500000, quantity: 2, category: "bottle" };

test("a shipping voucher never takes off more than the fee", () => {
  const voucher = { type: "SHIPPING", amount: 50000 };
  assert.deepEqual(discountFor(voucher, { lines: [bottle], shippingFee: 32000 }), { amount: 32000 });
  assert.deepEqual(discountFor(voucher, { lines: [bottle], shippingFee: 70000 }), { amount: 50000 });
});

test("a bill voucher respects its cap, minimum and categories", () => {
  const cart = { lines: [bottle, glass], shippingFee: 30000 };
  const bill = { type: "BILL", percent: 10 };
  assert.equal(discountFor(bill, cart).amount, 110000);
  assert.equal(discountFor({ ...bill, maxDiscount: 100000 }, cart).amount, 100000);
  assert.equal(discountFor({ ...bill, categories: ["glass"] }, cart).amount, 10000);
  assert.equal(discountFor({ ...bill, categories: ["zippo"] }, cart).reason, "CATEGORY");
  assert.equal(discountFor({ ...bill, minOrder: 2000000 }, cart).reason, "MIN_ORDER");
  assert.equal(discountFor({ type: "SHIPPING", amount: 20000, categories: ["glass"] }, cart).reason, "CATEGORY");
  // After a combo the line costs less, and the code works on that.
  const cheaper = { ...cart, lines: [{ ...bottle, amount: 900000 }, glass] };
  assert.equal(discountFor(bill, cheaper).amount, 100000);
  assert.equal(discountFor({ ...bill, minOrder: 1050000 }, cheaper).reason, "MIN_ORDER");
});

test("a week starts on Monday, Vietnam time", () => {
  assert.equal(weekKey(new Date("2027-01-17T16:59:00Z")), "2027-01-11"); // Sunday 23:59 in Vietnam
  assert.equal(weekKey(new Date("2027-01-17T17:00:00Z")), "2027-01-18");
  assert.equal(weekStart(new Date("2027-01-20T03:00:00Z")).toISOString(), "2027-01-17T17:00:00.000Z");
  assert.equal(isForOrder({ week: orderKey("65ea158ceb551b72aace4758") }), true);
  assert.equal(isForOrder({ week: "2027-01-18" }), false);
  assert.match(newCode(), /^HUOU-[A-Z2-9]{6}$/);
});

test("a typed code is found for its owner only, and says why it cannot be used", async () => {
  const [me, other] = [{ _id: "me" }, { _id: "other" }];
  const later = new Date(Date.now() + 1e6);
  const all = [{ code: "HUOU-ABC234", expiresAt: later }, { code: "HUOU-USED22", expiresAt: later, usedAt: new Date() }, { code: "HUOU-LATE22", expiresAt: new Date(0) }];
  voucherModel.findOne = ({ code, user }) => ({ lean: async () => (user === "me" && all.find((one) => one.code === code)) || null });
  for (const typed of ["HUOU-ABC234", " huou abc234 ", "abc234"]) assert.equal(await findByCode(me, typed), all[0]);
  for (const typed of ["", undefined, { $ne: "" }, "HUOU-ABC235", "ABC2345"]) await assert.rejects(findByCode(me, typed), { statusCode: 404 });
  await assert.rejects(findByCode(other, "ABC234"), { statusCode: 404 });
  await assert.rejects(findByCode(me, "USED22"), { statusCode: 409, message: /đã được dùng/ });
  await assert.rejects(findByCode(me, "LATE22"), { statusCode: 409, message: /hết hạn/ });
  await assert.rejects(findByCode(undefined, "ABC234"), { statusCode: 401 });
});
