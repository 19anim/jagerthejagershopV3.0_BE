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
    const { items } = req.body;
    const { slow, ...fast } = await estimateDelivery(req.body, items);
    const option = (delivery) => ({ deliveryPrice: delivery.fee ?? 0, isPending: delivery.fee === null, by: delivery.by, grams: delivery.grams, quote: signQuote(delivery, req.body, items) });
    return { ...option(fast), slow: slow ? { ...option(slow), open: slow.open, from: slow.from, until: slow.until } : null };
  }),
};

module.exports = deliveryController;
