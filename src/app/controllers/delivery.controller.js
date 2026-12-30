const { estimateDelivery, signQuote } = require("../../services/delivery.service");

const deliveryController = {
  estimate: async (req, res) => {
    try {
      const deliveryPrice = await estimateDelivery(req.body);
      return res.status(200).json({ deliveryPrice, quote: signQuote(deliveryPrice, req.body) });
    } catch (error) {
      return res.status(error.statusCode || 500).json({ errorMessage: error.message });
    }
  },
};

module.exports = deliveryController;
