const { WARDS, PROVINCES } = require("./delivery.service");
const { fail } = require("./voucher.service");
const { orderCode } = require("./orderStatus.service");
const { DAY_MS, dayKey, monthKey, dayStart, monthStart, addDays, shiftMonth } = require("../utils/vnTime.utils");

// What the numbers of the overview mean, in one place. The page repeats this in small words.
//
// A sale is an order placed in the period that is not cancelled now. Its money is the total on the order: after the
// discount and with the delivery fee, except where the shop still has to tell that fee.
const HOUR_MS = 3600000;
const SLOW_MS = 4 * HOUR_MS; // the 4-hour delivery counts from the order
const LATE = { SLOW_LEFT: HOUR_MS, CALL: 2 * HOUR_MS, STUCK: DAY_MS, STUCK_GHN: 6 * DAY_MS };
const OLD_MS = 30 * DAY_MS; // an open order older than this was forgotten rather than waiting
const LOW_STOCK = 10; // below this the shop's own pages say how many are left
const TOP_PRODUCTS = 5;
const TOP_AREAS = 6;
const MAX_ROWS = 30;
const GAMES = ["lion", "night", "runner"];
const PERIOD_DAYS = { today: 1, "7d": 7, "30d": 30 };

const sum = (list, value) => list.reduce((total, one) => total + value(one), 0);

// The period and the one before it, of the same length up to the same hour: today until 14:00 is compared with
// yesterday until 14:00, and the first 5 days of this month with the first 5 of the last.
const periodOf = ({ period = "today", month } = {}, now = new Date()) => {
  const days = typeof period === "string" && Object.hasOwn(PERIOD_DAYS, period) && PERIOD_DAYS[period];
  if (days) {
    const from = new Date(dayStart(dayKey(now)).getTime() - (days - 1) * DAY_MS);
    return { key: period, from, to: now, before: { from: new Date(from - days * DAY_MS), to: new Date(now - days * DAY_MS) }, isOpen: true };
  }
  const thisMonth = monthKey(now);
  const key = month || thisMonth;
  if (period !== "month" || !/^20\d\d-(0[1-9]|1[0-2])$/.test(key) || key > thisMonth) throw fail(400, "Khoảng thời gian không hợp lệ.");
  const from = monthStart(key);
  const isOpen = key === thisMonth;
  const before = monthStart(shiftMonth(key, -1));
  return {
    key: period, month: key, from, to: isOpen ? now : monthStart(shiftMonth(key, 1)), isOpen,
    before: { from: before, to: isOpen ? new Date(Math.min(before.getTime() + (now - from), from.getTime())) : from },
  };
};
const within = ({ from, to }) => ({ createdAt }) => createdAt >= from && createdAt < to;

// `total` is text: "560.000" from the website, "560,000" from its older pages, "560000" from Telegram. Null when there
// is no number in it.
const moneyOf = ({ total }) => {
  const digits = String(total ?? "").replace(/\D/g, "");
  return digits ? Number(digits) : null;
};
const isSale = ({ statusName }) => statusName !== "CANCELLED";

const count = (orders) => ({ orders: orders.length, money: sum(orders, (order) => moneyOf(order) || 0) });

const totals = (orders) => {
  const sales = orders.filter(isSale);
  const readable = sales.filter((order) => moneyOf(order) !== null).length;
  const { money } = count(sales);
  return {
    orders: sales.length, money, average: readable ? Math.round(money / readable) : null,
    cancelled: count(orders.filter((order) => !isSale(order))),
    completed: count(sales.filter(({ statusName }) => statusName === "COMPLETED")),
  };
};

// "Quận 1", "quan 1" and "Q.1" are one place.
const plain = (text) => String(text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase().trim()
  .replace(/^(?:(?:quan|huyen|thanh pho|thi xa|tinh|tp)\s+|tp\.\s*|q\.?\s*(?=\d))/, "").replace(/\s+/g, " ");
const clean = (text) => String(text || "").normalize("NFC").trim();
const districtOfWard = new Map(WARDS.map(({ name, district }) => [clean(name), district]));
const districts = new Map(WARDS.map(({ district }) => [plain(district), district]));
const provinces = new Map(PROVINCES.slice(1).map(({ name }) => [plain(name), name]));
const CITY = /ho chi minh|hcm|sai gon/;

// Where an order went: a district of the city by its old name, or another province. Orders typed into the Telegram bot
// carry the address of the admin, so they have none.
const areaOf = ({ source, ward, district, city }) => {
  if (source === "TELEGRAM") return { kind: "TELEGRAM" };
  const town = plain(city);
  if (town && !CITY.test(town)) return { kind: "PLACE", name: provinces.get(town) || clean(city) };
  const name = districtOfWard.get(clean(ward)) || districts.get(plain(district)) || clean(district);
  return name ? { kind: "PLACE", name } : { kind: "UNKNOWN" };
};
const methodOf = ({ shippingMethod, source }) => shippingMethod || (source === "TELEGRAM" ? "TELEGRAM" : "UNKNOWN");

const groupBy = (orders, keyOf) => {
  const groups = new Map();
  for (const order of orders) {
    const key = keyOf(order);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(order);
  }
  return [...groups];
};
const byOrders = (a, b) => b.orders - a.orders || b.money - a.money;

// The busiest places, the others together, then the orders without a place.
const areasOf = (sales) => {
  const all = groupBy(sales, (order) => JSON.stringify(areaOf(order))).map(([key, orders]) => ({ ...JSON.parse(key), ...count(orders) })).sort(byOrders);
  const places = all.filter(({ kind }) => kind === "PLACE");
  const shown = places.length > TOP_AREAS ? places.slice(0, TOP_AREAS - 1) : places;
  const rest = places.slice(shown.length);
  return [
    ...shown,
    ...(rest.length ? [{ kind: "REST", places: rest.length, orders: sum(rest, ({ orders }) => orders), money: sum(rest, ({ money }) => money) }] : []),
    ...all.filter(({ kind }) => kind !== "PLACE"),
  ];
};

// Only pieces: the price of each bottle at the time is not kept with the order, so money for each product would be a guess.
const productsOf = (sales) => {
  const pieces = new Map();
  for (const { items = [] } of sales) for (const { item, quantity } of items) pieces.set(String(item), (pieces.get(String(item)) || 0) + (quantity || 0));
  const all = [...pieces].map(([id, quantity]) => ({ id, quantity })).sort((a, b) => b.quantity - a.quantity || a.id.localeCompare(b.id));
  const rest = all.slice(TOP_PRODUCTS);
  return { top: all.slice(0, TOP_PRODUCTS), rest: { products: rest.length, quantity: sum(rest, ({ quantity }) => quantity) } };
};

// What combos and quantity prices did: the sales that used one, and each offer by what it took off. Names come from the
// orders, so a combo that was deleted since is still there.
const offersOf = (sales) => {
  const used = sales.filter(({ offers }) => offers?.length > 0);
  const rows = groupBy(used.flatMap(({ offers }) => offers), ({ kind, name }) => JSON.stringify({ kind, name }))
    .map(([key, some]) => ({ ...JSON.parse(key), times: some.length, count: sum(some, ({ count: n }) => n || 0), discount: sum(some, ({ saving }) => saving || 0) }))
    .sort((a, b) => b.discount - a.discount);
  return { ...count(used), discount: sum(used, ({ offerDiscount }) => offerDiscount || 0), rows };
};

const daysOf = (sales, { from, to }) => {
  const byDay = new Map(groupBy(sales, ({ createdAt }) => dayKey(createdAt)));
  const days = [];
  for (let at = from.getTime(); at < to.getTime(); at += DAY_MS) {
    const day = dayKey(new Date(at));
    days.push({ day, ...count(byDay.get(day) || []) });
  }
  return days;
};

// `orders` covers the period and the one before, each with its `statusName`.
const salesOf = (orders, period) => {
  const mine = orders.filter(within(period));
  const sales = mine.filter(isSale);
  return {
    ...totals(mine),
    shipping: sum(sales, ({ shippingFee }) => shippingFee || 0),
    before: totals(orders.filter(within(period.before))),
    days: daysOf(sales, period),
    products: productsOf(sales),
    offers: offersOf(sales),
    areas: areasOf(sales),
    methods: groupBy(sales, methodOf).map(([method, some]) => ({ method, ...count(some) })).sort(byOrders),
    // What these numbers cannot know.
    missing: {
      total: sales.filter((order) => moneyOf(order) === null).length,
      fee: sales.filter(({ shippingPending }) => shippingPending).length,
      method: sales.filter((order) => methodOf(order) === "UNKNOWN").length,
    },
  };
};

// Why an order needs the shop now, or nothing. `since` is when it reached its status; older orders did not write that down.
const reasonsOf = ({ statusName, createdAt, history = [], shippingMethod, shippingPending, deliveryDay }, now) => {
  const since = statusName === "CREATED" ? createdAt : history.at(-1)?.at || null;
  const age = now - (since || createdAt);
  const dueAt = shippingMethod === "GRAB_4H" ? new Date(createdAt.getTime() + SLOW_MS) : null;
  const reasons = [];
  let isUrgent = false;
  const add = (reason, urgent) => { reasons.push(reason); isUrgent = isUrgent || urgent; };
  if (dueAt && now - dueAt < DAY_MS) add("SLOW", dueAt - now < LATE.SLOW_LEFT);
  if (statusName === "CREATED") add("CALL", age > LATE.CALL);
  if (shippingPending && statusName !== "SHIPPING") add("FEE", false);
  // An order for a later day is not stuck while it waits for it; `dueOf` watches the day.
  if (!deliveryDay && statusName !== "CREATED" && age > (statusName === "SHIPPING" && shippingMethod === "GHN" ? LATE.STUCK_GHN : LATE.STUCK)) add("STUCK", true);
  return { reasons, isUrgent, since, dueAt };
};

const pressing = ({ isUrgent, dueAt, since, createdAt }) => [isUrgent ? 0 : 1, dueAt ? 0 : 1, (dueAt || since || createdAt).getTime()];
const byPressing = (a, b) => {
  const [one, two] = [pressing(a), pressing(b)];
  return one[0] - two[0] || one[1] - two[1] || one[2] - two[2];
};

const rowOf = (order) => ({
  id: String(order._id), code: orderCode(order), status: order.statusName, createdAt: order.createdAt, deliveryDay: order.deliveryDay || null,
  money: moneyOf(order), isFeeMissing: Boolean(order.shippingPending), pieces: sum(order.items || [], ({ quantity }) => quantity || 0),
  area: areaOf(order), method: order.shippingMethod || null,
});

// The open orders a buyer wants today or tomorrow, and those whose day has passed. One presses when its day is over, or
// when its part of today has begun and it is not on its way.
const dueOf = (open, now) => {
  const today = dayKey(now);
  const tomorrow = addDays(today, 1);
  const hour = (now - dayStart(today)) / HOUR_MS;
  return open.filter(({ deliveryDay }) => deliveryDay && deliveryDay.day <= tomorrow)
    .map((order) => {
      const { day, from } = order.deliveryDay;
      const when = day < today ? "LATE" : day === today ? "TODAY" : "TOMORROW";
      return { ...rowOf(order), when, isUrgent: when === "LATE" || (when === "TODAY" && hour >= from && order.statusName !== "SHIPPING") };
    })
    .sort((a, b) => a.deliveryDay.day.localeCompare(b.deliveryDay.day) || a.deliveryDay.from - b.deliveryDay.from || a.createdAt - b.createdAt);
};

const todoOf = (orders, now = new Date()) => {
  const open = orders.filter(({ statusName }) => !["COMPLETED", "CANCELLED"].includes(statusName));
  const all = open.map((order) => ({ ...rowOf(order), ...reasonsOf(order, now) })).filter(({ reasons }) => reasons.length > 0);
  // Ordered long ahead is not forgotten: its time runs from the chosen day.
  const isOld = ({ createdAt, deliveryDay }) => now - Math.max(createdAt, deliveryDay ? dayStart(deliveryDay.day) : 0) > OLD_MS;
  const fresh = all.filter((row) => !isOld(row)).sort(byPressing);
  const old = all.filter(isOld).sort((a, b) => b.createdAt - a.createdAt);
  return {
    due: dueOf(open, now), count: fresh.length, urgent: fresh.filter(({ isUrgent }) => isUrgent).length,
    orders: fresh.slice(0, MAX_ROWS), old: { count: old.length, orders: old.slice(0, MAX_ROWS) },
  };
};

// What the codes of the mini games did. Given: codes handed out in the period. Used, money and discount: the sales of the
// period that carry a code, whenever it was given. `gameByRun` finds the game of codes from before they kept it.
const gameOf = ({ orders, vouchers, gameByRun, players, period }) => {
  const byCode = new Map(vouchers.map((voucher) => [voucher.code, { ...voucher, game: voucher.game || gameByRun.get(voucher.runId) || null }]));
  const given = [...byCode.values()].filter(within(period));
  const used = orders.filter(within(period)).filter((order) => isSale(order) && order.voucherCode);
  const row = (isMine) => {
    const mine = used.filter(({ voucherCode }) => isMine(byCode.get(voucherCode)));
    const { orders: n, money } = count(mine);
    return { given: given.filter(isMine).length, used: n, money, discount: sum(mine, ({ voucherDiscount }) => voucherDiscount || 0) };
  };
  const rewardKey = ({ type, amount = 0, percent = 0, maxDiscount = 0 }) => JSON.stringify({ type, amount, percent, maxDiscount });
  const known = [...given, ...used.map(({ voucherCode }) => byCode.get(voucherCode)).filter(Boolean)];
  const unknown = row((voucher) => !GAMES.includes(voucher?.game));
  return {
    all: row(() => true),
    games: [
      ...GAMES.map((game) => ({ game, ...row((voucher) => voucher?.game === game), players: players[game] ?? null })),
      ...(unknown.given || unknown.used ? [{ game: null, ...unknown, players: null }] : []),
    ],
    rewards: [...new Set(known.map(rewardKey))]
      .map((key) => ({ ...JSON.parse(key), ...row((voucher) => Boolean(voucher) && rewardKey(voucher) === key) }))
      .sort((a, b) => b.type.localeCompare(a.type) || a.amount - b.amount || a.percent - b.percent),
  };
};

module.exports = { LOW_STOCK, GAMES, periodOf, within, moneyOf, areaOf, totals, salesOf, todoOf, gameOf };
