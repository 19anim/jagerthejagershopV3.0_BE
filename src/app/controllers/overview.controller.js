const { getOverview } = require("../../services/overview.service");

const overviewController = {
  getOverview: async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      const { period, month } = req.query;
      return res.status(200).json(await getOverview({ period, month }));
    } catch (error) {
      if (!error.statusCode) console.error("The overview failed:", error.message);
      return res.status(error.statusCode || 500).json({ errorMessage: error.statusCode ? error.message : "Không lấy được số liệu." });
    }
  },
};

module.exports = overviewController;
