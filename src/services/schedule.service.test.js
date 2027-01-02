const test = require("node:test");
const assert = require("node:assert/strict");
process.env.ACCESS_TOKEN_SECRET = "test-secret";
const { ShopSetting } = require("../model/shopSetting.model");
const { DEFAULT_SCHEDULE, loadSchedule, isDayOff, scheduleOf, currentSchedule, deliveryDayText, readDeliveryDay, saveSchedule } = require("./schedule.service");
const { WARDS, estimateDelivery, checkSlowOpen } = require("./delivery.service");

const vn = (text) => new Date(`${text}+07:00`);
const NOON = vn("2027-02-01T12:30:00"); // a Monday
const open = (more) => ({ ...DEFAULT_SCHEDULE, enabled: true, daysAhead: 5, ...more });
const stored = (schedule) => { ShopSetting.findOne = () => ({ lean: async () => (schedule ? { schedule } : null) }); };
const morning = (day, more) => ({ day, part: "morning", from: 8, until: 12, ...more });
const tetRest = [{ from: "2027-02-05", to: "2027-02-10" }];

test("nothing set: no days, no notice, no day off", async () => {
  stored(null);
  const { today, ...rest } = await currentSchedule(NOON);
  assert.equal(today, "2027-02-01");
  assert.deepEqual(rest, { enabled: false, parts: [], days: [], closed: [], reopensOn: null, lastOrder: null, notice: null });
});

test("today keeps the parts that have not begun, later days have all of them", () => {
  const { days, parts } = scheduleOf(open(), NOON);
  assert.deepEqual(parts.map(({ key }) => key), ["morning", "afternoon", "evening"]);
  assert.deepEqual(days.map(({ day }) => day), ["2027-02-01", "2027-02-02", "2027-02-03", "2027-02-04", "2027-02-05", "2027-02-06"]);
  assert.deepEqual(days[0], { day: "2027-02-01", reason: null, parts: ["afternoon", "evening"] });
  assert.deepEqual(days[1].parts, ["morning", "afternoon", "evening"]);
  const at = (time) => scheduleOf(open(), vn(`2027-02-01T${time}`)).days[0];
  assert.deepEqual(at("12:59:59").parts, ["afternoon", "evening"]);
  assert.deepEqual(at("13:00:00").parts, ["evening"]);
  assert.deepEqual(at("18:00:00"), { day: "2027-02-01", reason: "LATE", parts: [] });
});

test("the day changes at midnight in Vietnam, whatever the server's clock", () => {
  const first = (now) => scheduleOf(open(), now).days[0];
  assert.deepEqual(first(new Date("2027-02-01T16:59:59Z")), { day: "2027-02-01", reason: "LATE", parts: [] });
  assert.deepEqual(first(new Date("2027-02-01T17:00:00Z")), { day: "2027-02-02", reason: null, parts: ["morning", "afternoon", "evening"] });
  assert.equal(scheduleOf(open(), vn("2027-02-27T10:00:00")).days[2].day, "2027-03-01");
});

test("days off cannot be chosen and say so, until the shop opens again", () => {
  const rest = open({ closed: tetRest });
  const { days, closed, reopensOn } = scheduleOf(rest, NOON);
  assert.deepEqual(days.filter(({ reason }) => reason === "OFF").map(({ day }) => day), ["2027-02-05", "2027-02-06"]);
  assert.deepEqual([closed, reopensOn], [[{ ...tetRest[0], isNear: true }], null]);
  assert.equal(scheduleOf(rest, vn("2027-01-28T23:59:00")).closed[0].isNear, false);
  assert.equal(scheduleOf(rest, vn("2027-01-29T00:00:00")).closed[0].isNear, true);
  assert.equal(scheduleOf(rest, vn("2027-02-10T23:59:00")).reopensOn, "2027-02-11");
  assert.deepEqual(scheduleOf(rest, vn("2027-02-11T00:00:00")).closed, []);
  assert.deepEqual([vn("2027-02-04T23:59:00"), vn("2027-02-05T00:00:00"), vn("2027-02-10T23:59:00"), vn("2027-02-11T00:00:00")].map((now) => isDayOff(rest, now)), [false, true, true, false]);
  // Days off are told even where no day can be booked.
  assert.equal(scheduleOf({ ...rest, enabled: false }, NOON).closed.length, 1);
});

test("the last order day is an offer only until Tết", () => {
  const on = (day) => scheduleOf({ ...DEFAULT_SCHEDULE, lastOrderDay: "2027-01-28" }, vn(`${day}T10:00:00`)).lastOrder;
  assert.deepEqual(on("2027-01-02"), { day: "2027-01-28", tet: "2027-02-06", isPast: false, isNear: false });
  assert.equal(on("2027-01-21").isNear, true);
  assert.deepEqual([on("2027-01-28").isPast, on("2027-01-28").isNear], [false, true]);
  assert.deepEqual([on("2027-01-29").isPast, on("2027-01-29").isNear], [true, false]);
  assert.equal(on("2027-02-06"), null);
});

test("the owner's words show until their last day", () => {
  const on = (day, notice) => scheduleOf({ ...DEFAULT_SCHEDULE, notice }, vn(`${day}T23:00:00`)).notice;
  const notice = { vi: "Tết shop giao tới 29", en: "", until: "2027-02-04" };
  assert.deepEqual(on("2027-02-04", notice), { vi: notice.vi, en: notice.vi });
  assert.equal(on("2027-02-05", notice), null);
  assert.deepEqual(on("2027-02-05", { vi: "a", en: "b", until: "" }), { vi: "a", en: "b" });
});

test("an order without a day asks nothing of the settings", async () => {
  ShopSetting.findOne = () => { throw new Error("not needed"); };
  for (const by of ["GRAB", "GRAB_4H", "GHN"]) for (const none of [undefined, null]) assert.equal(await readDeliveryDay(none, by), null);
});

test("a chosen day is kept with its hours", async () => {
  stored(open());
  assert.deepEqual(await readDeliveryDay({ ...morning("2027-02-04"), more: "x" }, "GRAB", NOON), morning("2027-02-04"));
  assert.equal(deliveryDayText(morning("2027-02-04")), "Thứ Năm 4/2, buổi sáng (8h đến 12h)");
});

test("a page open past midnight, past the part or past the last day cannot order that day", async () => {
  stored(open());
  const refuse = (wanted, now, message) => assert.rejects(readDeliveryDay(wanted, "GRAB", now), { statusCode: 409, message });
  const evening = { day: "2027-02-01", part: "evening", from: 18, until: 21 };
  assert.deepEqual(await readDeliveryDay(evening, "GRAB", vn("2027-02-01T17:59:00")), evening);
  await refuse(evening, vn("2027-02-01T18:00:00"), /quá giờ hẹn giao buổi tối/);
  await refuse(evening, vn("2027-02-02T00:00:00"), /không còn đặt được/);
  await refuse(morning("2027-02-07"), NOON, /không còn đặt được/);
});

test("a setting changed since the page was opened counts", async () => {
  const refuse = async (schedule, message, by = "GRAB") => {
    stored(schedule);
    await assert.rejects(readDeliveryDay(morning("2027-02-04"), by, NOON), { statusCode: 409, message });
  };
  await refuse(null, /ngừng nhận hẹn/);
  await refuse(open({ enabled: false }), /ngừng nhận hẹn/);
  await refuse(open({ closed: [{ from: "2027-02-04", to: "2027-02-04" }] }), /Shop nghỉ Thứ Năm 4\/2/);
  await refuse(open({ daysAhead: 2 }), /không còn đặt được/);
  const [first, ...others] = DEFAULT_SCHEDULE.parts;
  await refuse(open({ parts: [{ ...first, on: false }, ...others] }), /không còn giao buổi sáng/);
  await refuse(open({ parts: [{ ...first, from: 9 }, ...others] }), /vừa đổi thành 9h đến 12h/);
  await refuse(open(), /GHN không hẹn/, "GHN");
  await refuse(open(), /4 tiếng không hẹn/, "GRAB_4H");
});

test("nonsense in place of a day is refused", async () => {
  stored(open());
  for (const wrong of ["2027-02-04", 5, {}, { day: { $ne: null }, part: "morning" }, morning("4/2/2027"), morning("2027-02-04", { part: "toString" })]) {
    await assert.rejects(readDeliveryDay(wrong, "GRAB", NOON), { statusCode: 400 });
  }
});

test("no 4-hour delivery on a day off", async () => {
  const today = (await currentSchedule()).today;
  const always = { delivery: { slow: { from: 0, until: 24 } } };
  const ward = WARDS.find(({ km }) => km > 8 && km < 10).name;
  const store = (closed) => { ShopSetting.findOne = () => ({ lean: async () => ({ ...always, schedule: { closed } }) }); };
  store([]);
  assert.deepEqual([(await estimateDelivery({ ward })).slow.open, (await estimateDelivery({ ward })).slow.isDayOff], [true, false]);
  await checkSlowOpen("GRAB_4H");
  store([{ from: today, to: today }]);
  assert.deepEqual([(await estimateDelivery({ ward })).slow.open, (await estimateDelivery({ ward })).slow.isDayOff], [false, true]);
  await assert.rejects(checkSlowOpen("GRAB_4H"), { statusCode: 409, message: /shop nghỉ/ });
  await checkSlowOpen("GRAB");
});

test("only sensible settings are stored", async () => {
  const saved = [];
  ShopSetting.findOneAndUpdate = async (_filter, { $set }) => { saved.push($set.schedule); };
  const good = { ...DEFAULT_SCHEDULE, enabled: true, lastOrderDay: "2027-01-28", notice: { vi: " Giao tới\n29 Tết ", en: "", until: "2027-02-05" } };
  const result = await saveSchedule({ ...good, extra: 1, closed: [{ from: "2027-02-08", to: "2027-02-10" }, { from: "2027-02-05", to: "2027-02-07" }, { from: "2027-04-30", to: "2027-04-30" }] });
  assert.deepEqual(result.closed, [{ from: "2027-02-05", to: "2027-02-10" }, { from: "2027-04-30", to: "2027-04-30" }]);
  assert.equal(result.notice.vi, "Giao tới 29 Tết");
  assert.ok(!("extra" in result));
  assert.deepEqual(saved, [result]);
  const [first, ...others] = DEFAULT_SCHEDULE.parts;
  const wrong = [
    null, { ...good, daysAhead: 0 }, { ...good, daysAhead: 61 }, { ...good, daysAhead: "7" }, { ...good, closed: null }, { ...good, closed: [{ from: "2027-02-05" }] },
    { ...good, closed: [{ from: "2027-02-30", to: "2027-03-01" }] }, { ...good, closed: [{ from: "2027-02-05", to: "2027-02-04" }] }, { ...good, closed: [{ from: "2027-02-05", to: "2028-02-04" }] },
    { ...good, lastOrderDay: "2027-02-06" }, { ...good, lastOrderDay: "soon" }, { ...good, notice: { vi: "", en: "only" } }, { ...good, notice: { vi: "x".repeat(201) } },
    { ...good, parts: [] }, { ...good, parts: [{ ...first, from: 12 }, ...others] }, { ...good, parts: [{ ...first, from: 8.5 }, ...others] }, { ...good, parts: DEFAULT_SCHEDULE.parts.map((part) => ({ ...part, on: false })) },
  ];
  for (const body of wrong) await assert.rejects(saveSchedule(body), { statusCode: 400 });
  assert.equal(saved.length, 1);
  stored(result);
  assert.deepEqual(await loadSchedule(), result);
});
