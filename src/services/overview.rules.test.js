const test = require("node:test");
const assert = require("node:assert/strict");
const { periodOf, moneyOf, areaOf, salesOf, todoOf, gameOf } = require("./overview.rules");

const vn = (text) => new Date(`${text}+07:00`); // a moment by the clock in Vietnam
const NOW = vn("2027-01-02T14:00:00");
let nextId = 0;
const order = (createdAt, more = {}) => ({
  _id: `64b0000000000000000${String(++nextId).padStart(5, "0")}`, createdAt: vn(createdAt), statusName: "CREATED", total: "100.000",
  source: "WEB", shippingMethod: "GRAB", city: "TP. Hồ Chí Minh", ward: "Phường Bến Thành", items: [{ item: "a", quantity: 1 }], ...more,
});
const sales = (orders, wanted, now = NOW) => salesOf(orders, periodOf(wanted, now));

test("a day starts at midnight in Vietnam, and yesterday counts only up to this hour", () => {
  const orders = [
    order("2027-01-02T00:00:00"), order("2027-01-02T13:59:59"),
    order("2027-01-01T23:59:59"), order("2027-01-01T13:59:59"), order("2027-01-01T00:00:00"), order("2026-12-31T23:59:59"),
  ];
  const today = sales(orders, { period: "today" });
  assert.equal(today.orders, 2);
  assert.equal(today.before.orders, 2);
  assert.deepEqual(today.days, [{ day: "2027-01-02", orders: 2, money: 200000 }]);
  // 06:59 in Vietnam is still the day before in UTC
  assert.equal(sales([order("2027-01-02T06:30:00")], { period: "today" }, vn("2027-01-02T06:59:00")).orders, 1);
});

test("7 and 30 days end today and are compared with the days right before", () => {
  const week = periodOf({ period: "7d" }, NOW);
  assert.deepEqual([week.from, week.to, week.before.from, week.before.to], [vn("2026-12-27T00:00:00"), NOW, vn("2026-12-20T00:00:00"), vn("2026-12-26T14:00:00")]);
  assert.equal(sales([], { period: "7d" }).days.length, 7);
  const month = sales([], { period: "30d" });
  assert.equal(month.days.length, 30);
  assert.equal(month.days[0].day, "2026-12-04");
});

test("a month runs from its first to its last moment in Vietnam", () => {
  const orders = [order("2026-11-30T23:59:59"), order("2026-12-01T00:00:00"), order("2026-12-31T23:59:59"), order("2027-01-01T00:00:00")];
  const december = sales(orders, { period: "month", month: "2026-12" });
  assert.equal(december.orders, 2);
  assert.equal(december.before.orders, 1);
  assert.equal(december.days.length, 31);
  assert.equal(december.days[30].orders, 1);
});

test("this month is compared with the same days of the month before, never with more than that month", () => {
  const january = periodOf({ period: "month" }, NOW);
  assert.equal(january.month, "2027-01");
  assert.deepEqual([january.before.from, january.before.to], [vn("2026-12-01T00:00:00"), vn("2026-12-02T14:00:00")]);
  const march = periodOf({ period: "month" }, vn("2027-03-31T10:00:00"));
  assert.deepEqual(march.before, { from: vn("2027-02-01T00:00:00"), to: vn("2027-03-01T00:00:00") });
  assert.deepEqual(periodOf({ period: "month", month: "2027-01" }, NOW), january);
});

test("an unknown period or a month to come is refused", () => {
  for (const wanted of [{ period: "year" }, { period: "toString" }, { period: ["7d"] }, { period: { $gt: "" } }, { period: "month", month: "2027-02" }, { period: "month", month: "2026-13" }, { period: "month", month: { $gt: "" } }]) {
    assert.throws(() => periodOf(wanted, NOW), { statusCode: 400 });
  }
});

test("every way the total was written is read, and a total without a number is not guessed", () => {
  assert.deepEqual(["560.000", "560,000", "560000", "1.120.000 VNĐ", 560000, "", undefined, "abc"].map((total) => moneyOf({ total })), [560000, 560000, 560000, 1120000, 560000, null, null, null]);
  const { orders, money, average, missing } = sales([order("2027-01-02T09:00:00", { total: undefined }), order("2027-01-02T10:00:00", { total: "300.000" })]);
  assert.deepEqual([orders, money, average, missing.total], [2, 300000, 300000, 1]);
});

test("cancelled orders are counted apart and nowhere else", () => {
  const result = sales([
    order("2027-01-02T09:00:00", { statusName: "CANCELLED", total: "900.000", shippingFee: 50000, items: [{ item: "b", quantity: 9 }], voucherCode: "X" }),
    order("2027-01-02T10:00:00", { statusName: "COMPLETED", total: "230.000", shippingFee: 30000 }),
  ]);
  assert.deepEqual([result.orders, result.money, result.average, result.shipping], [1, 230000, 230000, 30000]);
  assert.deepEqual(result.cancelled, { orders: 1, money: 900000 });
  assert.deepEqual(result.completed, { orders: 1, money: 230000 });
  assert.deepEqual(result.products.top, [{ id: "a", quantity: 1 }]);
  assert.equal(result.areas.length, 1);
  assert.equal(result.days[0].orders, 1);
});

test("no orders at all gives no average and empty lists", () => {
  const result = sales([]);
  assert.deepEqual([result.orders, result.money, result.average], [0, 0, null]);
  assert.deepEqual([result.products.top, result.areas, result.methods], [[], [], []]);
});

test("orders are placed by ward, by old district names, by province, or said to have no place", () => {
  const name = (place) => areaOf({ source: "WEB", ...place }).name;
  assert.equal(name({ ward: "Phường Bến Thành", city: "TP. Hồ Chí Minh" }), "Quận 1");
  assert.equal(name({ ward: "Phường Bến Thành".normalize("NFD") }), "Quận 1");
  for (const district of ["Quận 1", "quận 1", "Q.1", "1", "Quan 1"]) assert.equal(name({ district, ward: "Đa Kao", city: "Hồ Chí Minh" }), "Quận 1");
  assert.equal(name({ district: "Phú Nhuận", city: "TP.HCM" }), "Quận Phú Nhuận");
  assert.equal(name({ ward: "Cầu Giấy", city: "Hà Nội" }), "Hà Nội");
  assert.equal(name({ district: "Cau Giay", city: "ha noi" }), "Hà Nội");
  assert.equal(name({ district: "Somewhere", city: "" }), "Somewhere");
  assert.deepEqual(areaOf({ source: "WEB" }), { kind: "UNKNOWN" });
  // the bot saves the address of the admin, not of the buyer
  assert.deepEqual(areaOf({ source: "TELEGRAM", ward: "Phường Bến Thành" }), { kind: "TELEGRAM" });
});

test("many areas fold into one line and nothing gets lost", () => {
  const cities = ["Hà Nội", "An Giang", "Cà Mau", "Huế", "Lào Cai", "Nghệ An", "Gia Lai", "Đồng Nai"];
  const orders = [...cities.map((city) => order("2027-01-02T09:00:00", { city })), order("2027-01-02T09:00:00", { city: "Huế" }), order("2027-01-02T09:00:00", { source: "TELEGRAM", shippingMethod: null })];
  const { areas, methods } = sales(orders);
  assert.equal(areas[0].name, "Huế");
  assert.deepEqual(areas.map(({ kind }) => kind), ["PLACE", "PLACE", "PLACE", "PLACE", "PLACE", "REST", "TELEGRAM"]);
  assert.equal(areas.reduce((total, { orders: n }) => total + n, 0), 10);
  assert.deepEqual(methods, [{ method: "GRAB", orders: 9, money: 900000 }, { method: "TELEGRAM", orders: 1, money: 100000 }]);
});

test("older orders without a delivery method or with an open fee are reported, not guessed", () => {
  const { missing, methods } = sales([order("2027-01-02T09:00:00", { shippingMethod: undefined }), order("2027-01-02T09:00:00", { shippingMethod: "GHN", shippingPending: true })]);
  assert.deepEqual(missing, { total: 0, fee: 1, method: 1 });
  assert.ok(methods.some(({ method }) => method === "UNKNOWN"));
});

const reasons = (orders, now = NOW) => todoOf(orders, now).orders.map(({ reasons: list, isUrgent }) => [list.join("+"), isUrgent]);

test("new orders wait for a call, and press after two hours", () => {
  assert.deepEqual(reasons([order("2027-01-02T13:00:00")]), [["CALL", false]]);
  assert.deepEqual(reasons([order("2027-01-02T11:00:00")]), [["CALL", true]]);
});

test("a 4-hour order shows its time until it is done, and presses in the last hour", () => {
  const slow = (createdAt, more) => order(createdAt, { shippingMethod: "GRAB_4H", ...more });
  const onTheWay = { statusName: "SHIPPING", history: [{ status: "SHIPPING", at: vn("2027-01-02T12:00:00") }] };
  assert.deepEqual(reasons([slow("2027-01-02T12:30:00", onTheWay)]), [["SLOW", false]]);
  assert.deepEqual(reasons([slow("2027-01-02T10:30:00", onTheWay)]), [["SLOW", true]]);
  assert.deepEqual(todoOf([slow("2027-01-02T10:30:00")], NOW).orders[0].dueAt, vn("2027-01-02T14:30:00"));
  assert.deepEqual(reasons([slow("2027-01-02T09:00:00", { statusName: "COMPLETED" })]), []);
});

test("a fee still to be told stays until the order is on its way", () => {
  const far = (statusName, at = "2027-01-02T12:00:00") => order("2027-01-02T12:00:00", { statusName, shippingMethod: "GHN", shippingPending: true, history: [{ status: statusName, at: vn(at) }] });
  assert.deepEqual(reasons([far("CONFIRMED")]), [["FEE", false]]);
  assert.deepEqual(reasons([far("SHIPPING")]), []);
});

test("an order that stands still is stuck, later for GHN", () => {
  const since = (statusName, at, shippingMethod = "GRAB") => order("2026-12-20T09:00:00", { statusName, shippingMethod, history: [{ status: statusName, at: vn(at) }] });
  assert.deepEqual(reasons([since("PAID", "2027-01-01T15:00:00")]), []);
  assert.deepEqual(reasons([since("PAID", "2027-01-01T13:00:00")]), [["STUCK", true]]);
  assert.deepEqual(reasons([since("SHIPPING", "2026-12-28T09:00:00", "GHN")]), []);
  assert.deepEqual(reasons([since("SHIPPING", "2026-12-26T09:00:00", "GHN")]), [["STUCK", true]]);
});

test("orders for a chosen day wait for it, and press when it has come", () => {
  const booked = (id, day, part, more) => order("2026-12-20T09:00:00", {
    _id: `64b0000000000000000000${id}`, statusName: "CONFIRMED", history: [{ status: "CONFIRMED", at: vn("2026-12-20T10:00:00") }],
    deliveryDay: { day, part, ...(part === "morning" ? { from: 8, until: 12 } : { from: 18, until: 21 }) }, ...more,
  });
  const rows = [
    booked("a1", "2027-01-03", "morning"), booked("a2", "2027-01-02", "evening"), booked("a3", "2027-01-02", "morning"), booked("a4", "2027-01-02", "morning", { statusName: "SHIPPING" }),
    booked("a5", "2027-01-01", "evening"), booked("a6", "2027-01-04", "morning"), booked("a7", "2027-01-01", "morning", { statusName: "COMPLETED" }), order("2027-01-02T13:00:00"),
  ];
  const { due, orders } = todoOf(rows, NOW);
  assert.deepEqual(due.map(({ code, when, isUrgent }) => [code, when, isUrgent]), [
    ["0000A5", "LATE", true], ["0000A3", "TODAY", true], ["0000A4", "TODAY", false], ["0000A2", "TODAY", false], ["0000A1", "TOMORROW", false],
  ]);
  assert.deepEqual(orders.map(({ reasons: list }) => list), [["CALL"]]); // not stuck while they wait
  // Just before midnight the day after tomorrow is not due, at midnight it is.
  const codes = (now) => todoOf([booked("a6", "2027-01-04", "morning")], vn(now)).due.length;
  assert.deepEqual([codes("2027-01-02T23:59:59"), codes("2027-01-03T00:00:00")], [0, 1]);
  // Ordered 40 days ahead and never called: still to do, not forgotten.
  const early = order("2026-11-23T09:00:00", { deliveryDay: { day: "2027-01-05", part: "morning", from: 8, until: 12 } });
  assert.deepEqual([todoOf([early], NOW).count, todoOf([early], NOW).old.count], [1, 0]);
});

test("an older order without a history says so instead of guessing since when", () => {
  const [row] = todoOf([order("2026-12-20T09:00:00", { statusName: "CONFIRMED", history: undefined })], NOW).orders;
  assert.deepEqual([row.since, row.reasons], [null, ["STUCK"]]);
});

test("orders forgotten for more than 30 days stand apart", () => {
  const { orders, count, old } = todoOf([order("2024-04-01T09:00:00"), order("2024-05-01T09:00:00", { statusName: "COMPLETED" }), order("2027-01-02T13:00:00")], NOW);
  assert.deepEqual([orders.length, count, old.count, old.orders.length], [1, 1, 1, 1]);
});

test("what presses comes first, a 4-hour order before the others", () => {
  const rows = [
    order("2027-01-02T13:30:00", { _id: "64b0000000000000000000a1" }), order("2027-01-02T08:00:00", { _id: "64b0000000000000000000a2" }),
    order("2027-01-02T10:30:00", { _id: "64b0000000000000000000a3", shippingMethod: "GRAB_4H" }), order("2027-01-02T13:00:00", { _id: "64b0000000000000000000a4", shippingMethod: "GRAB_4H" }),
  ];
  assert.deepEqual(todoOf(rows, NOW).orders.map(({ code }) => code), ["0000A3", "0000A2", "0000A4", "0000A1"]);
});

test("a row of the list has nothing personal in it", () => {
  const text = JSON.stringify(todoOf([order("2027-01-02T11:00:00", { receipentName: "Nguyễn An", phoneNumber: 900000001, address: "12 Lê Lợi", userName: "an" })], NOW));
  for (const secret of ["Nguyễn An", "900000001", "Lê Lợi", '"an"']) assert.ok(!text.includes(secret));
});

test("codes are counted for the game they came from, also when they were given before the period", () => {
  const period = periodOf({ period: "7d" }, NOW);
  const voucher = (code, createdAt, more) => ({ code, runId: `run-${code}`, type: "SHIPPING", amount: 20000, percent: 0, maxDiscount: 0, createdAt: vn(createdAt), ...more });
  const vouchers = [
    voucher("LION", "2027-01-01T09:00:00", { game: "lion" }), voucher("LION2", "2027-01-01T09:00:00", { game: "lion" }),
    voucher("NIGHT", "2026-12-01T09:00:00"), voucher("OLD", "2026-12-28T09:00:00", { type: "BILL", amount: 0, percent: 10, maxDiscount: 100000 }),
  ];
  const orders = [
    order("2027-01-01T10:00:00", { voucherCode: "LION", voucherDiscount: 20000, total: "400.000" }),
    order("2027-01-01T11:00:00", { voucherCode: "LION2", voucherDiscount: 20000, statusName: "CANCELLED" }),
    order("2027-01-01T12:00:00", { voucherCode: "NIGHT", voucherDiscount: 15000, total: "300.000" }),
    order("2026-12-22T12:00:00", { voucherCode: "OLD", voucherDiscount: 50000 }),
  ];
  const { all, games, rewards } = gameOf({ orders, vouchers, gameByRun: new Map([["run-NIGHT", "night"]]), players: { lion: 4, night: 0 }, period });
  assert.deepEqual(all, { given: 3, used: 2, money: 700000, discount: 35000 });
  assert.deepEqual(games, [
    { game: "lion", given: 2, used: 1, money: 400000, discount: 20000, players: 4 },
    { game: "night", given: 0, used: 1, money: 300000, discount: 15000, players: 0 },
    { game: "runner", given: 0, used: 0, money: 0, discount: 0, players: null },
    { game: null, given: 1, used: 0, money: 0, discount: 0, players: null },
  ]);
  assert.deepEqual(rewards.map(({ type, given, used }) => [type, given, used]), [["SHIPPING", 2, 2], ["BILL", 1, 0]]);
});

test("combos and quantity prices are counted from the sales, and older orders have none", () => {
  const combo = (saving) => ({ kind: "COMBO", name: "Quà biếu", count: 1, saving });
  const result = sales([
    order("2027-01-02T09:00:00", { total: "500.000", offers: [combo(30000), { kind: "QUANTITY", name: "Chai 40ml", count: 10, saving: 50000 }], offerDiscount: 80000 }),
    order("2027-01-02T10:00:00", { total: "480.000", offers: [combo(30000)], offerDiscount: 30000 }),
    order("2027-01-02T11:00:00", { statusName: "CANCELLED", offers: [combo(30000)], offerDiscount: 30000 }),
    order("2027-01-02T12:00:00"),
  ]);
  assert.deepEqual([result.orders, result.money], [3, 1080000]); // the totals are what was paid, as before
  assert.deepEqual(result.offers, {
    orders: 2, money: 980000, discount: 110000,
    rows: [{ kind: "COMBO", name: "Quà biếu", times: 2, count: 2, discount: 60000 }, { kind: "QUANTITY", name: "Chai 40ml", times: 1, count: 10, discount: 50000 }],
  });
  assert.deepEqual(sales([order("2027-01-02T12:00:00")]).offers, { orders: 0, money: 0, discount: 0, rows: [] });
});
