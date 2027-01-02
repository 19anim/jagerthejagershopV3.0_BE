const productModel = require("../../model/product.model");
const offerService = require("../../services/offer.service");
const { sendBulkEnquiry } = require("../../services/enquiry.service");
const { fail } = require("../../services/voucher.service");
const { withLiveImages } = require("./products.controller");
const { normalizeInventoryItems, loadLines } = require("./orders.controller");

const MAX_LINES = 200;

const answer = (work) => async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    return res.status(200).json(await work(req));
  } catch (error) {
    if (!error.statusCode) console.error("Offer request failed:", error.message);
    return res.status(error.statusCode || 500).json({ errorMessage: error.statusCode ? error.message : "Có lỗi xảy ra, vui lòng thử lại." });
  }
};

// The products as the product pages get them, so the site can show them and put them in the cart.
const loadShown = async (combos) => {
  const ids = [...new Set(combos.flatMap(({ parts }) => parts.map(({ product }) => String(product._id))))];
  const products = ids.length ? await withLiveImages(await productModel.find({ _id: { $in: ids } }).select("-description").populate("category").lean()) : [];
  return new Map(products.map((product) => [String(product._id), product]));
};
const showParts = (parts, products) => parts.map(({ product, quantity }) => ({ product: products.get(String(product._id)), quantity })).filter(({ product }) => product);
const showCombo = ({ id, name, price, normal, saving, parts }, products) => ({ _id: id, name, price, normal, saving, items: showParts(parts, products) });

const offersController = {
  // The combos on sale today that the stock is enough for, those that save most first.
  live: answer(async () => {
    const combos = (await offerService.liveCombos()).filter(({ sets }) => sets > 0).sort((a, b) => b.saving - a.saving);
    const products = await loadShown(combos);
    return { combos: combos.map((combo) => showCombo(combo, products)) };
  }),
  price: answer(async ({ body }) => {
    const items = body?.items;
    if (!Array.isArray(items) || items.length > MAX_LINES || items.some((item) => !/^[a-f0-9]{24}$/i.test(String(item?._id)))) throw fail(400, "Giỏ hàng không hợp lệ.");
    const lines = await loadLines(normalizeInventoryItems(items.map(({ _id, quantity }) => ({ _id: String(_id), quantity }))));
    const { lines: priced, offers, subtotal, discount, total, suggestion } = await offerService.priceWithSuggestion(lines);
    const products = suggestion && (await loadShown([suggestion.combo]));
    return {
      lines: priced.map(({ item, quantity, price, amount }) => ({ _id: item, quantity, price, amount })),
      offers, subtotal, discount, total,
      suggestion: suggestion && { combo: showCombo(suggestion.combo, products), missing: showParts(suggestion.missing, products), saving: suggestion.saving },
    };
  }),
  combos: answer(() => offerService.listCombos()),
  createCombo: answer(({ body }) => offerService.createCombo(body)),
  updateCombo: answer(({ params, body }) => offerService.updateCombo(params.id, body)),
  deleteCombo: answer(({ params }) => offerService.deleteCombo(params.id)),
  saveQuantityPrices: answer(({ params, body }) => offerService.saveQuantityPrices(params.productId, body)),
  bulkEnquiry: answer(({ body, headers, ip }) => sendBulkEnquiry(body, { address: String(headers["x-forwarded-for"] || ip).split(",")[0].trim() })),
};

module.exports = offersController;
