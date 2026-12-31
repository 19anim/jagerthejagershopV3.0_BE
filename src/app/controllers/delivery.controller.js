const { deliveryConfig, saveRates, estimateDelivery, signQuote } = require("../../services/delivery.service");

const answer = (work) => async (req, res) => {
  try {
    return res.status(200).json(await work(req));
  } catch (error) {
    if (!error.statusCode) console.error("Delivery request failed:", error.message);
    return res.status(error.statusCode || 500).json({ errorMessage: error.statusCode ? error.message : "Không thể tính phí giao hàng." });
  }
};

const deliveryController = {
  config: answer(() => deliveryConfig()),
  saveConfig: answer((req) => saveRates(req.body)),
  estimate: answer(async (req) => {
    const fee = await estimateDelivery(req.body);
    return { deliveryPrice: fee ?? 0, isPending: fee === null, quote: signQuote(fee, req.body) };
  }),
};

module.exports = deliveryController;
