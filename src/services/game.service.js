const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const { ShopSetting, GAME_THEMES } = require("../model/shopSetting.model");
const { fail } = require("./voucher.service");
const runner = require("../game/engine");
const night = require("../game/night");
const lion = require("../game/lion");

// The rules of each mini game. Pages from before the second game do not say which one they play.
const RULES = { runner, night, lion };

const MAX_TIERS = 6;
const RUN_LIFE = "1h";
const RESULT_LIFE = "24h";

// Handing out vouchers is off until the shop turns it on.
const DEFAULT_CONFIG = {
  enabled: true,
  theme: "lion",
  rewardsEnabled: false,
  weeklyLimit: 30,
  voucherDays: 7,
  orderBonus: true, // one more voucher for every order completed this week
  tiers: [
    { score: 500, type: "SHIPPING", amount: 20000 },
    { score: 1000, type: "SHIPPING", amount: 50000 },
    { score: 2000, type: "BILL", percent: 10, maxDiscount: 100000 },
  ],
};
const TIER_DEFAULTS = { amount: 0, percent: 0, maxDiscount: 0, minOrder: 0, categories: [] };
const cleanTier = ({ score, type, amount, percent, maxDiscount, minOrder, categories }) => ({
  score, type,
  amount: amount || 0, percent: percent || 0, maxDiscount: maxDiscount || 0, minOrder: minOrder || 0,
  categories: (categories || []).map(String),
});

const readConfig = async () => {
  const doc = await ShopSetting.findOne({ key: "main" }).lean();
  const saved = doc?.game?.tiers?.length ? doc.game : {};
  const config = { ...DEFAULT_CONFIG, ...saved };
  return {
    enabled: config.enabled,
    theme: config.theme,
    rewardsEnabled: config.rewardsEnabled,
    weeklyLimit: config.weeklyLimit,
    voucherDays: config.voucherDays,
    orderBonus: config.orderBonus !== false,
    tiers: config.tiers.map((tier) => cleanTier({ ...TIER_DEFAULTS, ...tier })),
  };
};

const whole = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const isId = (id) => typeof id === "string" && id.length === 24 && mongoose.isValidObjectId(id);

// The settings to store, or an error message for the admin.
const checkConfig = (body) => {
  const { enabled, theme = DEFAULT_CONFIG.theme, rewardsEnabled, weeklyLimit, voucherDays, orderBonus = DEFAULT_CONFIG.orderBonus, tiers } = body || {};
  if (typeof enabled !== "boolean" || typeof rewardsEnabled !== "boolean" || typeof orderBonus !== "boolean") return { error: "Cài đặt game không hợp lệ." };
  if (!GAME_THEMES.includes(theme)) return { error: "Chủ đề game không hợp lệ." };
  if (!whole(weeklyLimit, 0, 10000)) return { error: "Số mã mỗi tuần phải từ 0 đến 10000." };
  if (!whole(voucherDays, 1, 90)) return { error: "Hạn dùng phải từ 1 đến 90 ngày." };
  if (!Array.isArray(tiers) || tiers.length < 1 || tiers.length > MAX_TIERS) return { error: `Cần từ 1 đến ${MAX_TIERS} mốc điểm.` };
  const clean = [];
  for (const raw of tiers) {
    const tier = cleanTier({ ...TIER_DEFAULTS, ...raw, categories: Array.isArray(raw?.categories) ? raw.categories : [] });
    if (!whole(tier.score, 1, 100000)) return { error: "Mốc điểm không hợp lệ." };
    if (clean.length && tier.score <= clean[clean.length - 1].score) return { error: "Các mốc điểm phải tăng dần." };
    if (!whole(tier.minOrder, 0, 100000000) || !whole(tier.maxDiscount, 0, 100000000)) return { error: "Số tiền không hợp lệ." };
    if (!tier.categories.every(isId)) return { error: "Danh mục không hợp lệ." };
    if (tier.type === "SHIPPING") {
      if (!whole(tier.amount, 1000, 1000000)) return { error: "Mức giảm ship phải từ 1.000 đến 1.000.000." };
      Object.assign(tier, { percent: 0, maxDiscount: 0 });
    } else if (tier.type === "BILL") {
      if (!whole(tier.percent, 1, 50)) return { error: "Phần trăm giảm phải từ 1 đến 50." };
      tier.amount = 0;
    } else return { error: "Loại quà không hợp lệ." };
    clean.push(tier);
  }
  return { config: { enabled, theme, rewardsEnabled, weeklyLimit, voucherDays, orderBonus, tiers: clean } };
};

const saveConfig = (config) =>
  ShopSetting.findOneAndUpdate({ key: "main" }, { $set: { game: config } }, { upsert: true, new: true, setDefaultsOnInsert: true });

// A run and its result travel as signed tokens, so nothing is stored until a voucher is claimed.
const secret = (use) => `${process.env.ACCESS_TOKEN_SECRET}:game-${use}`;
const sign = (use, data, expiresIn) => jwt.sign(data, secret(use), { algorithm: "HS256", expiresIn });
const read = (use, token) => {
  try {
    return jwt.verify(token, secret(use), { algorithms: ["HS256"] });
  } catch (error) {
    throw fail(400, "Ván chơi không hợp lệ hoặc đã hết hạn.");
  }
};

const startRun = (now = Date.now(), wanted = "runner") => {
  const game = Object.hasOwn(RULES, wanted) ? wanted : "runner";
  // The lion climbs the same posts for everybody on one day.
  const seed = game === "lion" ? lion.seedOfDay(now) : crypto.randomInt(0, 2 ** 31);
  return { seed, run: sign("run", { id: crypto.randomBytes(12).toString("hex"), seed, game, at: now }, RUN_LIFE) };
};

// Replays the run on the server. A run cannot end sooner than it takes to play.
const finishRun = ({ run, presses }, now = Date.now()) => {
  const { id, seed, at, game = "runner" } = read("run", run);
  const { replay, isPressList, TICKS_PER_SECOND } = RULES[game];
  if (!isPressList(presses)) throw fail(400, "Ván chơi không hợp lệ.");
  const { score, ticks } = replay(seed, presses);
  if (now - at < (ticks / TICKS_PER_SECOND) * 1000 * 0.97) throw fail(400, "Ván chơi không hợp lệ.");
  return { score, result: sign("result", { id, score, game }, RESULT_LIFE) };
};

const readResult = (result) => read("result", result);
const readRun = (run) => read("run", run);

module.exports = { DEFAULT_CONFIG, readConfig, checkConfig, saveConfig, startRun, finishRun, readResult, readRun };
