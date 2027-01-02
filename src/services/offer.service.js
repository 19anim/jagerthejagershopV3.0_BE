const comboModel = require("../model/combo.model");
const productModel = require("../model/product.model");
const { dayKey } = require("../utils/vnTime.utils");
const { cleanLine } = require("./gift.service");
const { fail } = require("./voucher.service");
const { isOnDay, describeCombo, isWorthIt, priceCart, suggestCombo } = require("./offer.rules");

// Combos and quantity prices as the owner keeps them, and the price of a cart with them.
const NAME_LENGTH = 60;
const MAX_COMBOS = 30;
const MAX_PRODUCTS = 8; // in one combo
const MAX_QUANTITY = 99;
const MAX_TIERS = 5;
const MAX_PRICE = 1000000000;
const ID = /^[a-f0-9]{24}$/i;

const isWhole = (value, min, max) => typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;

const loadProducts = async (combos) => {
  const ids = [...new Set(combos.flatMap(({ items }) => items.map(({ product }) => String(product))))];
  const products = ids.length ? await productModel.find({ _id: { $in: ids } }) : [];
  return new Map(products.map((product) => [String(product._id), product]));
};

// The combos a buyer can have today.
const liveCombos = async (now = new Date()) => {
  const today = dayKey(now);
  const combos = (await comboModel.find({ enabled: true }).lean()).filter((combo) => isOnDay(combo, today));
  if (combos.length === 0) return [];
  const products = await loadProducts(combos);
  return combos.map((combo) => describeCombo(combo, products)).filter((combo) => combo && isWorthIt(combo));
};

// What the goods cost now. `lines` come from loadLines; each comes back with `amount`.
const priceLines = async (lines, now) => priceCart(lines, await liveCombos(now));

const priceWithSuggestion = async (lines, now) => {
  const combos = await liveCombos(now);
  const priced = priceCart(lines, combos);
  return { ...priced, suggestion: suggestCombo(lines, combos, priced) };
};

const cleanDay = (value) => {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) {
    throw fail(400, "Ngày không hợp lệ.");
  }
  return value;
};

const cleanCombo = async (body) => {
  const name = cleanLine(body?.name);
  if (!name || name.length > NAME_LENGTH) throw fail(400, `Tên combo cần có và tối đa ${NAME_LENGTH} ký tự.`);
  const items = Array.isArray(body.items) ? body.items : [];
  if (items.some((item) => typeof item?.product !== "string" || !ID.test(item.product) || !isWhole(item.quantity, 1, MAX_QUANTITY))) {
    throw fail(400, `Sản phẩm trong combo không hợp lệ, mỗi món từ 1 đến ${MAX_QUANTITY}.`);
  }
  if (new Set(items.map(({ product }) => product.toLowerCase())).size !== items.length) throw fail(400, "Mỗi sản phẩm chỉ chọn một lần trong combo.");
  if (items.length > MAX_PRODUCTS) throw fail(400, `Combo có tối đa ${MAX_PRODUCTS} sản phẩm khác nhau.`);
  if (items.reduce((total, { quantity }) => total + quantity, 0) < 2) throw fail(400, "Combo cần ít nhất 2 món.");
  if (!isWhole(body.price, 1, MAX_PRICE)) throw fail(400, "Giá combo không hợp lệ.");
  const [startDay, endDay] = [cleanDay(body.startDay), cleanDay(body.endDay)];
  if (startDay && endDay && endDay < startDay) throw fail(400, "Ngày kết thúc phải từ ngày bắt đầu trở đi.");
  const clean = items.map(({ product, quantity }) => ({ product: product.toLowerCase(), quantity }));
  const products = await loadProducts([{ items: clean }]);
  if (clean.some(({ product }) => !products.has(product))) throw fail(400, "Sản phẩm không tồn tại.");
  return { name, items: clean, price: body.price, startDay, endDay, enabled: body.enabled === true };
};

// Why buyers do not see a combo, or LIVE.
const stateOf = (combo, described, today) => {
  if (!combo.enabled) return "OFF";
  if (!described) return "GONE";
  if (combo.startDay && today < combo.startDay) return "SOON";
  if (combo.endDay && today > combo.endDay) return "ENDED";
  if (!isWorthIt(described)) return "DEAR";
  return described.sets === 0 ? "SOLD_OUT" : "LIVE";
};

const listCombos = async (now = new Date()) => {
  const combos = await comboModel.find().sort({ createdAt: -1 }).lean();
  const products = await loadProducts(combos);
  return combos.map((combo) => {
    const described = describeCombo(combo, products);
    return {
      _id: String(combo._id), name: combo.name, price: combo.price, startDay: combo.startDay, endDay: combo.endDay, enabled: combo.enabled,
      items: combo.items.map(({ product, quantity }) => ({ product: String(product), quantity })),
      state: stateOf(combo, described, dayKey(now)),
    };
  });
};

const checkId = (id) => {
  if (!ID.test(String(id))) throw fail(404, "Không tìm thấy combo.");
  return String(id);
};

const createCombo = async (body) => {
  const combo = await cleanCombo(body);
  if ((await comboModel.countDocuments()) >= MAX_COMBOS) throw fail(409, `Shop chỉ lưu tối đa ${MAX_COMBOS} combo. Xóa bớt combo cũ trước nhé.`);
  await comboModel.create(combo);
  return listCombos();
};
const updateCombo = async (id, body) => {
  const changed = await comboModel.findByIdAndUpdate(checkId(id), { $set: await cleanCombo(body) }, { new: true });
  if (!changed) throw fail(404, "Không tìm thấy combo.");
  return listCombos();
};
// Orders keep the name and the saving of their combo, so deleting one changes no order.
const deleteCombo = async (id) => {
  await comboModel.findByIdAndDelete(checkId(id));
  return listCombos();
};

const saveQuantityPrices = async (productId, body) => {
  const product = ID.test(String(productId)) && (await productModel.findById(String(productId)));
  if (!product) throw fail(404, "Không tìm thấy sản phẩm.");
  const rows = body?.quantityPrices;
  if (!Array.isArray(rows) || rows.length > MAX_TIERS) throw fail(400, `Mỗi sản phẩm có tối đa ${MAX_TIERS} mức giá theo số lượng.`);
  if (rows.some((row) => !isWhole(row?.from, 2, 9999) || !isWhole(row?.price, 1, MAX_PRICE))) throw fail(400, "Số lượng phải từ 2 trở lên và giá phải là số nguyên.");
  const tiers = rows.map(({ from, price }) => ({ from, price })).sort((a, b) => a.from - b.from);
  tiers.forEach(({ from, price }, i) => {
    if (i > 0 && from === tiers[i - 1].from) throw fail(400, `Có hai giá cho mức từ ${from} chai.`);
    const before = i > 0 ? tiers[i - 1].price : product.priceInInteger;
    if (price >= before) throw fail(400, i > 0 ? `Giá từ ${from} chai phải thấp hơn mức trước đó.` : `Giá từ ${from} chai phải thấp hơn giá lẻ của sản phẩm.`);
  });
  await productModel.updateOne({ _id: product._id }, { $set: { quantityPrices: tiers } });
  return { _id: String(product._id), quantityPrices: tiers };
};

module.exports = { liveCombos, priceLines, priceWithSuggestion, listCombos, createCombo, updateCombo, deleteCombo, saveQuantityPrices };
