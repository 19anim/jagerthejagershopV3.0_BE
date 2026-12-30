const mongoose = require("mongoose");
const { ShopSetting, SHOP3D_THEMES, SEASONS, MAX_SEASON_PRODUCTS } = require("../../model/shopSetting.model");

const toResponse = (doc) => ({
  shop3dTheme: doc?.shop3dTheme || "auto",
  seasonProducts: doc?.seasonProducts || {},
});
const saveSettings = (values) =>
  ShopSetting.findOneAndUpdate({ key: "main" }, { $set: values }, { upsert: true, new: true, setDefaultsOnInsert: true }).lean();

const getShop3dTheme = async (req, res) => {
  try {
    const doc = await ShopSetting.findOne({ key: "main" }).lean();
    return res.status(200).json(toResponse(doc));
  } catch (error) {
    console.error("Loading the 3D shop theme failed:", error.message);
    return res.status(500).json({ errorMessage: "Không tải được cài đặt." });
  }
};

const setShop3dTheme = async (req, res) => {
  const { shop3dTheme } = req.body || {};
  if (!SHOP3D_THEMES.includes(shop3dTheme)) {
    return res.status(400).json({ errorMessage: "Chủ đề không hợp lệ." });
  }
  try {
    return res.status(200).json(toResponse(await saveSettings({ shop3dTheme })));
  } catch (error) {
    console.error("Saving the 3D shop theme failed:", error.message);
    return res.status(500).json({ errorMessage: "Không lưu được cài đặt." });
  }
};

const setSeasonProducts = async (req, res) => {
  const { theme, productIds } = req.body || {};
  if (!SEASONS.includes(theme)) return res.status(400).json({ errorMessage: "Chủ đề không hợp lệ." });
  // A 24-character string: isValidObjectId alone also accepts numbers and any 12 characters.
  const isId = (id) => typeof id === "string" && id.length === 24 && mongoose.isValidObjectId(id);
  if (!Array.isArray(productIds) || !productIds.every(isId)) {
    return res.status(400).json({ errorMessage: "Danh sách sản phẩm không hợp lệ." });
  }
  const ids = [...new Set(productIds)];
  if (ids.length > MAX_SEASON_PRODUCTS) {
    return res.status(400).json({ errorMessage: `Mỗi mùa chọn tối đa ${MAX_SEASON_PRODUCTS} sản phẩm.` });
  }
  try {
    return res.status(200).json(toResponse(await saveSettings({ [`seasonProducts.${theme}`]: ids })));
  } catch (error) {
    console.error("Saving the seasonal products failed:", error.message);
    return res.status(500).json({ errorMessage: "Không lưu được cài đặt." });
  }
};

module.exports = { getShop3dTheme, setShop3dTheme, setSeasonProducts };
