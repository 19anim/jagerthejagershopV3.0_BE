const voucherModel = require("../../model/voucher.model");
const gameService = require("../../services/game.service");
const { DAY_MS, fail, weekKey, newCode, discountFor, usable } = require("../../services/voucher.service");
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

const claim = async ({ user, body }) => {
  const { result, score: tierScore } = body || {};
  const { id: runId, score } = gameService.readResult(result);
  const config = await gameService.readConfig();
  if (!config.enabled || !config.rewardsEnabled) throw fail(409, "Hiện shop chưa phát mã giảm giá.");
  const tier = config.tiers.find((one) => one.score === tierScore);
  if (!tier || score < tier.score) throw fail(400, "Ván này chưa đủ điểm cho mốc quà đã chọn.");

  const now = new Date();
  const week = weekKey(now);
  if (await voucherModel.exists({ user: user._id, week })) throw fail(409, "Bạn đã nhận mã của tuần này rồi. Thứ Hai quay lại nhé.");
  if (await voucherModel.exists({ runId })) throw fail(409, "Ván này đã được đổi quà.");
  if ((await voucherModel.countDocuments({ week })) >= config.weeklyLimit) throw fail(409, "Mã của tuần này đã phát hết. Thứ Hai quay lại nhé.");

  const { score: _tier, ...reward } = tier;
  try {
    const voucher = await voucherModel.create({
      ...reward, code: newCode(), user: user._id, week, runId, score,
      expiresAt: new Date(now.getTime() + config.voucherDays * DAY_MS),
    });
    return toVoucher(voucher);
  } catch (error) {
    // Two claims at the same moment: the unique indexes let only one through.
    if (error.code === DUPLICATE_KEY) throw fail(409, "Bạn đã nhận mã của tuần này rồi. Thứ Hai quay lại nhé.");
    throw error;
  }
};

const gameController = {
  getConfig: answer(async () => {
    const { enabled, theme, rewardsEnabled, voucherDays, tiers } = await gameService.readConfig();
    return { enabled, theme, rewardsEnabled, voucherDays, tiers };
  }),
  getAdminConfig: answer(async () => {
    const [config, givenThisWeek] = [await gameService.readConfig(), await voucherModel.countDocuments({ week: weekKey() })];
    return { ...config, givenThisWeek };
  }),
  setConfig: answer(async ({ body }) => {
    const { config, error } = gameService.checkConfig(body);
    if (error) throw fail(400, error);
    await gameService.saveConfig(config);
    return config;
  }),
  start: answer(async () => {
    const { enabled } = await gameService.readConfig();
    if (!enabled) throw fail(409, "Trò chơi đang tạm nghỉ.");
    return gameService.startRun();
  }),
  finish: answer(async ({ body }) => gameService.finishRun(body || {})),
  claim: answer(claim),
  myVouchers: answer(async ({ user }) => {
    const vouchers = await voucherModel.find({ user: user._id }).sort({ createdAt: -1 }).limit(20).lean();
    return vouchers.map(toVoucher);
  }),
  // The buyer's unused vouchers with what each takes off this cart, best first.
  forCart: answer(async ({ user, body }) => {
    const { items, shippingFee } = body || {};
    if (!Array.isArray(items) || items.length === 0) return [];
    const lines = await loadLines(normalizeInventoryItems(items));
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
