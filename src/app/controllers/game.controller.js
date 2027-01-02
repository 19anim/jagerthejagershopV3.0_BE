const voucherModel = require("../../model/voucher.model");
const gameScoreModel = require("../../model/gameScore.model");
const orderModel = require("../../model/order.model");
const statusModel = require("../../model/status.model");
const gameService = require("../../services/game.service");
const challengeService = require("../../services/challenge.service");
const { DAY_MS, fail, weekKey, weekStart, orderKey, newCode, discountFor, findByCode, usable } = require("../../services/voucher.service");
const { priceLines } = require("../../services/offer.service");
const { normalizeInventoryItems, loadLines } = require("./orders.controller");

const DUPLICATE_KEY = 11000;

const toVoucher = ({ _id, code, score, type, amount, percent, maxDiscount, minOrder, categories, expiresAt, usedAt }) => ({
  _id, code, score, type, amount, percent, maxDiscount, minOrder, categories, expiresAt, usedAt,
});

const answer = (action) => async (req, res) => {
  try {
    return res.status(200).json(await action(req));
  } catch (error) {
    if (!error.statusCode) console.error("Mini game request failed:", error.message);
    return res.status(error.statusCode || 500).json({ errorMessage: error.statusCode ? error.message : "Có lỗi xảy ra, vui lòng thử lại." });
  }
};

// What this account may still trade a run for: the free voucher of the week, then one for each order
// completed this week. Returns undefined when everything has been used.
const nextClaim = async (user, { orderBonus }, now) => {
  const week = weekKey(now);
  if (!(await voucherModel.exists({ user: user._id, week }))) return week;
  const completed = orderBonus && (await statusModel.findOne({ statusName: "COMPLETED" }).lean());
  if (!completed) return undefined;
  const orders = await orderModel
    .find({ userName: user.userName, isGuess: { $ne: true }, status: completed._id, updatedAt: { $gte: weekStart(now) } })
    .select("_id").lean();
  const keys = orders.map(({ _id }) => orderKey(_id));
  const used = new Set((await voucherModel.find({ user: user._id, week: { $in: keys } }).select("week").lean()).map((voucher) => voucher.week));
  return keys.find((key) => !used.has(key));
};

const claim = async ({ user, body }) => {
  const { result, score: tierScore } = body || {};
  const { id: runId, score, game } = gameService.readResult(result);
  const config = await gameService.readConfig();
  if (!config.enabled || !config.rewardsEnabled) throw fail(409, "Hiện shop chưa phát mã giảm giá.");
  const tier = config.tiers.find((one) => one.score === tierScore);
  if (!tier || score < tier.score) throw fail(400, "Ván này chưa đủ điểm cho mốc quà đã chọn.");

  const now = new Date();
  const week = await nextClaim(user, config, now);
  if (!week) {
    throw fail(409, config.orderBonus
      ? "Bạn đã nhận mã của tuần này rồi. Mỗi đơn hoàn tất trong tuần được đổi thêm 1 mã, hoặc thứ Hai quay lại nhé."
      : "Bạn đã nhận mã của tuần này rồi. Thứ Hai quay lại nhé.");
  }
  if (await voucherModel.exists({ runId })) throw fail(409, "Ván này đã được đổi quà.");
  if ((await voucherModel.countDocuments({ createdAt: { $gte: weekStart(now) } })) >= config.weeklyLimit) throw fail(409, "Mã của tuần này đã phát hết. Thứ Hai quay lại nhé.");

  const { score: _tier, ...reward } = tier;
  try {
    const voucher = await voucherModel.create({
      ...reward, code: newCode(), user: user._id, week, runId, score, game,
      expiresAt: new Date(now.getTime() + config.voucherDays * DAY_MS),
    });
    return toVoucher(voucher);
  } catch (error) {
    // Two claims at the same moment: the unique indexes let only one through.
    if (error.code === DUPLICATE_KEY) throw fail(409, "Bạn đã nhận mã của tuần này rồi. Thứ Hai quay lại nhé.");
    throw error;
  }
};

const BOARD_SIZE = 10;
const BOARD_GAMES = ["night", "lion"];

// Enough for a player to know a friend, not enough to find an account.
const shortName = (name = "") => `${name.slice(0, 2)}***${name.length > 4 ? name.slice(-1) : ""}`;

const readBoard = async (user, game, now = new Date()) => {
  const week = { game, week: weekKey(now) };
  const best = await gameScoreModel.find(week).sort({ score: -1, updatedAt: 1 }).limit(BOARD_SIZE).populate("user", "userName").lean();
  const board = {
    rows: best.filter((row) => row.user).map((row) => ({ name: shortName(row.user.userName), score: row.score, isMe: Boolean(user) && String(row.user._id) === String(user._id) })),
  };
  const own = user && (await gameScoreModel.findOne({ ...week, user: user._id }).lean());
  if (!own) return board;
  return { ...board, best: own.score, rank: 1 + (await gameScoreModel.countDocuments({ ...week, score: { $gt: own.score } })) };
};

const saveScore = async ({ user, body }) => {
  const { id: runId, score, game } = gameService.readResult(body?.result);
  if (!BOARD_GAMES.includes(game)) throw fail(400, "Trò chơi này không có bảng xếp hạng.");
  const now = new Date();
  if (score > 0) {
    const mine = { user: user._id, game, week: weekKey(now) };
    try {
      await gameScoreModel.updateOne(mine, { $setOnInsert: { score, runId } }, { upsert: true });
      await gameScoreModel.updateOne({ ...mine, score: { $lt: score } }, { $set: { score, runId } });
    } catch (error) {
      if (error.code !== DUPLICATE_KEY) throw error; // somebody else already stands there with this very shift
    }
  }
  return readBoard(user, game, now);
};

// A shared climb tells a friend's page every touch in it. Whoever hands those in as their own gets nothing.
const finish = async ({ body }) => {
  const done = gameService.finishRun(body || {});
  const { id: runId, seed, game } = gameService.readRun(body.run);
  if (game === "lion" && (await challengeService.isCopy({ seed, runId }, body.presses))) {
    throw fail(409, "Lượt leo này trùng với một lượt đã được chia sẻ nên không được tính.");
  }
  return done;
};

const challenge = async ({ body, headers, ip }) => {
  const { enabled } = await gameService.readConfig();
  if (!enabled) throw fail(409, "Trò chơi đang tạm nghỉ.");
  const { run, ...climb } = body || {};
  let runId;
  try {
    const signed = run && gameService.readRun(run);
    if (signed && signed.seed === climb.seed) runId = signed.id;
  } catch (_error) {
    // an old run is no reason not to share the climb
  }
  const address = String(headers["x-forwarded-for"] || ip).split(",")[0].trim();
  return challengeService.createChallenge(climb, { address, runId });
};

// The goods of a cart at what they cost after combos and quantity prices.
const pricedLines = async (items) => (await priceLines(await loadLines(normalizeInventoryItems(items)))).lines;

const gameController = {
  getConfig: answer(async () => {
    const { enabled, theme, rewardsEnabled, voucherDays, orderBonus, tiers } = await gameService.readConfig();
    return { enabled, theme, rewardsEnabled, voucherDays, orderBonus, tiers };
  }),
  getAdminConfig: answer(async () => {
    const [config, givenThisWeek] = [await gameService.readConfig(), await voucherModel.countDocuments({ createdAt: { $gte: weekStart() } })];
    return { ...config, givenThisWeek };
  }),
  setConfig: answer(async ({ body }) => {
    const { config, error } = gameService.checkConfig(body);
    if (error) throw fail(400, error);
    await gameService.saveConfig(config);
    return config;
  }),
  start: answer(async ({ body }) => {
    const { enabled } = await gameService.readConfig();
    if (!enabled) throw fail(409, "Trò chơi đang tạm nghỉ.");
    return gameService.startRun(undefined, body?.game);
  }),
  finish: answer(finish),
  challenge: answer(challenge),
  getChallenge: answer(async ({ params }) => challengeService.readChallenge(params.key)),
  claim: answer(claim),
  // Pages from before the lion game do not say which board they want.
  board: answer(async ({ user, query }) => readBoard(user, BOARD_GAMES.includes(query.game) ? query.game : BOARD_GAMES[0])),
  saveScore: answer(saveScore),
  myVouchers: answer(async ({ user }) => {
    const vouchers = await voucherModel.find({ user: user._id }).sort({ createdAt: -1 }).limit(20).lean();
    return vouchers.map(toVoucher);
  }),
  // The buyer's unused vouchers with what each takes off this cart, best first.
  // A code the buyer typed: the voucher as in `forCart`, or why it cannot be used.
  byCode: answer(async ({ user, body }) => {
    const { code, items, shippingFee } = body || {};
    const voucher = await findByCode(user, code);
    if (!Array.isArray(items) || items.length === 0) throw fail(400, "Giỏ hàng đang trống.");
    const lines = await pricedLines(items);
    const { amount, reason } = discountFor(voucher, { lines, shippingFee: Number(shippingFee) || 0 });
    return { ...toVoucher(voucher), discount: amount, reason };
  }),
  forCart: answer(async ({ user, body }) => {
    const { items, shippingFee } = body || {};
    if (!Array.isArray(items) || items.length === 0) return [];
    const lines = await pricedLines(items);
    const vouchers = await voucherModel.find(usable(user)).lean();
    return vouchers
      .map((voucher) => {
        const { amount, reason } = discountFor(voucher, { lines, shippingFee: Number(shippingFee) || 0 });
        return { ...toVoucher(voucher), discount: amount, reason };
      })
      .sort((a, b) => b.discount - a.discount);
  }),
};

module.exports = gameController;
