const mongoose = require("mongoose");

// Shop-wide settings, one document (key "main"): the seasonal theme, and which products each season
// puts in the 3D shop's seasonal corner.
const SEASONS = ["tet", "christmas", "midautumn", "halloween"];
const SHOP3D_THEMES = ["auto", "none", ...SEASONS];
const MAX_SEASON_PRODUCTS = 6;

const productList = { type: [{ type: mongoose.Schema.Types.ObjectId, ref: "Products" }], default: undefined };

const shopSettingSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, default: "main" },
    shop3dTheme: { type: String, enum: SHOP3D_THEMES, default: "auto" },
    seasonProducts: Object.fromEntries(SEASONS.map((season) => [season, productList])),
  },
  { timestamps: true }
);

const ShopSetting = mongoose.model("ShopSettings", shopSettingSchema);
module.exports = { ShopSetting, SHOP3D_THEMES, SEASONS, MAX_SEASON_PRODUCTS };
