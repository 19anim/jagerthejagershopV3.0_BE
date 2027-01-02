const orderModel = require("../model/order.model");
const statusModel = require("../model/status.model");
const productModel = require("../model/product.model");
const voucherModel = require("../model/voucher.model");
const gameScoreModel = require("../model/gameScore.model");
const { weekKey } = require("./voucher.service");
const { monthKey } = require("../utils/vnTime.utils");
const { LOW_STOCK, periodOf, within, totals, salesOf, todoOf, gameOf } = require("./overview.rules");

// Everything the overview reads from an order. No name, no phone number, no street.
const FIELDS = "total status source items createdAt history shippingFee shippingPending shippingMethod deliveryDay ward district city voucherCode voucherDiscount offers offerDiscount";
const CLOSED = ["COMPLETED", "CANCELLED"];
const BOARD_GAMES = ["night", "lion"];

const loadStatuses = async () => new Map((await statusModel.find().lean()).map(({ _id, statusName }) => [String(_id), statusName]));
const loadOrders = async (filter, statuses) =>
  (await orderModel.find(filter).select(FIELDS).lean()).map((order) => ({ ...order, statusName: statuses.get(String(order.status?.[0])) || "CREATED" }));

const loadLowStock = async () =>
  (await productModel.find({ stock: { $lt: LOW_STOCK } }).select("name stock").sort({ stock: 1, name: 1 }).lean())
    .map(({ _id, name, stock }) => ({ id: String(_id), name, stock: Math.max(stock || 0, 0) }));
const loadTodo = async (statuses, now) => {
  const closed = [...statuses].filter(([, name]) => CLOSED.includes(name)).map(([id]) => id);
  const [open, stock] = await Promise.all([loadOrders({ createdAt: { $ne: null }, status: { $nin: closed } }, statuses), loadLowStock()]);
  return { ...todoOf(open, now), stock };
};

const loadGame = async (orders, period, now) => {
  const codes = orders.map(({ voucherCode }) => voucherCode).filter(Boolean);
  const week = weekKey(now);
  const [vouchers, waiting, ...counts] = await Promise.all([
    voucherModel.find({ $or: [{ createdAt: { $gte: period.from, $lt: period.to } }, { code: { $in: codes } }] })
      .select("code game runId type amount percent maxDiscount createdAt").lean(),
    voucherModel.countDocuments({ usedAt: null, expiresAt: { $gt: now } }),
    ...BOARD_GAMES.map((game) => gameScoreModel.countDocuments({ game, week })),
  ]);
  const runs = vouchers.filter(({ game }) => !game).map(({ runId }) => runId);
  const found = runs.length ? await gameScoreModel.find({ runId: { $in: runs } }).select("runId game").lean() : [];
  const gameByRun = new Map(found.map(({ runId, game }) => [runId, game]));
  const players = Object.fromEntries(BOARD_GAMES.map((game, i) => [game, counts[i]]));
  return { ...gameOf({ orders, vouchers, gameByRun, players, period }), waiting };
};

const withNames = async (products) => {
  const found = await productModel.find({ _id: { $in: products.top.map(({ id }) => id) } }).select("name").lean();
  const names = new Map(found.map(({ _id, name }) => [String(_id), name]));
  return { ...products, top: products.top.map((product) => ({ ...product, name: names.get(product.id) || null })) };
};

const getOverview = async (wanted, now = new Date()) => {
  const period = periodOf(wanted, now);
  const statuses = await loadStatuses();
  const [orders, todo, first] = await Promise.all([
    loadOrders({ createdAt: { $gte: period.before.from, $lt: period.to } }, statuses),
    loadTodo(statuses, now),
    orderModel.findOne({ createdAt: { $ne: null } }).sort({ createdAt: 1 }).select("createdAt").lean(),
  ]);
  const sales = salesOf(orders, period);
  const [products, game] = await Promise.all([withNames(sales.products), loadGame(orders, period, now)]);
  const thisMonth = monthKey(now);
  return { now, period, thisMonth, firstMonth: first ? monthKey(first.createdAt) : thisMonth, todo, sales: { ...sales, products }, game };
};

// The short version for the shop's chat: today, 7 days and this month, and what is waiting.
const getReport = async (now = new Date()) => {
  const periods = ["today", "7d", "month"].map((period) => periodOf({ period }, now));
  const statuses = await loadStatuses();
  const from = new Date(Math.min(...periods.map(({ before }) => before.from)));
  const [orders, todo] = await Promise.all([loadOrders({ createdAt: { $gte: from, $lt: now } }, statuses), loadTodo(statuses, now)]);
  return { now, todo, periods: periods.map((period) => ({ key: period.key, ...totals(orders.filter(within(period))), before: totals(orders.filter(within(period.before))) })) };
};

module.exports = { getOverview, getReport };
