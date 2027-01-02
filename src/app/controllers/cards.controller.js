const cardService = require("../../services/card.service");
const { announceCardReport } = require("../../telegram/card-message");

const answer = (work, status = 200) => async (req, res) => {
  res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" });
  try {
    return res.status(status).json(await work(req));
  } catch (error) {
    if (!error.statusCode) console.error("Card request failed:", error.message);
    return res.status(error.statusCode || 500).json({ errorMessage: error.statusCode ? error.message : "Có lỗi xảy ra, vui lòng thử lại." });
  }
};
const addressOf = ({ headers, ip }) => String(headers["x-forwarded-for"] || ip).split(",")[0].trim();

module.exports = {
  create: answer((req) => cardService.createCard(req.body, { address: addressOf(req) }), 201),
  open: answer(({ params }) => cardService.openCard(params.key)),
  report: answer(async (req) => {
    announceCardReport(await cardService.reportCard(req.params.key, { address: addressOf(req) }));
    return { ok: true };
  }),
  list: answer(({ query }) => cardService.listCards(query)),
  find: answer(({ params }) => cardService.findCard(params.key)),
  moderate: answer(({ params, body }) => cardService.moderateCard(params.key, body?.status)),
};
