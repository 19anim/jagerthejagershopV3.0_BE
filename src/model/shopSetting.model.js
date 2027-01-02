const mongoose = require("mongoose");

// Shop-wide settings, one document (key "main"): the seasonal theme, and which products each season
// puts in the 3D shop's seasonal corner. `game` is the mini game and `delivery` the shipping fee: unset means the
// defaults in game.service.js and delivery.service.js. `schedule` is on which days the shop delivers, see schedule.service.js.
const SEASONS = ["tet", "christmas", "midautumn", "halloween"];
const SHOP3D_THEMES = ["auto", "none", ...SEASONS];
// The mini game: the running game in one season ("season" follows the shop's own theme), or "night",
// the night shift.
const GAME_THEMES = ["season", ...SEASONS, "night", "lion"];
const MAX_SEASON_PRODUCTS = 6;

const productList = { type: [{ type: mongoose.Schema.Types.ObjectId, ref: "Products" }], default: undefined };

const gameTier = new mongoose.Schema(
  {
    score: Number,
    type: { type: String, enum: ["SHIPPING", "BILL"] },
    amount: Number,
    percent: Number,
    maxDiscount: Number,
    minOrder: Number,
    categories: [{ type: mongoose.Schema.Types.ObjectId, ref: "Categories" }],
  },
  { _id: false }
);
const gameSchema = new mongoose.Schema(
  { enabled: Boolean, theme: { type: String, enum: GAME_THEMES }, rewardsEnabled: Boolean, weeklyLimit: Number, voucherDays: Number, orderBonus: Boolean, tiers: [gameTier] },
  { _id: false }
);

const deliverySchema = new mongoose.Schema(
  {
    firstKm: Number,
    firstFee: Number,
    perKm: Number,
    maxKm: Number,
    slow: { to5: Number, to10: Number, to15: Number, to20: Number, perKm: Number, from: Number, until: Number },
    ghn: { cityFirst: Number, cityStep: Number, southFirst: Number, southStep: Number, farFirst: Number, farStep: Number, surcharge: Number },
  },
  { _id: false }
);

const scheduleSchema = new mongoose.Schema(
  {
    enabled: Boolean,
    daysAhead: Number,
    parts: [{ _id: false, key: String, on: Boolean, from: Number, until: Number }],
    closed: [{ _id: false, from: String, to: String }],
    lastOrderDay: String,
    notice: { vi: String, en: String, until: String },
  },
  { _id: false }
);

const shopSettingSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, default: "main" },
    shop3dTheme: { type: String, enum: SHOP3D_THEMES, default: "auto" },
    seasonProducts: Object.fromEntries(SEASONS.map((season) => [season, productList])),
    game: { type: gameSchema, default: undefined },
    delivery: { type: deliverySchema, default: undefined },
    schedule: { type: scheduleSchema, default: undefined },
  },
  { timestamps: true }
);

const ShopSetting = mongoose.model("ShopSettings", shopSettingSchema);
module.exports = { ShopSetting, SHOP3D_THEMES, SEASONS, GAME_THEMES, MAX_SEASON_PRODUCTS };
