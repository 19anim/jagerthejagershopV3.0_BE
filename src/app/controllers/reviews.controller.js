const reviews = require("../../services/review.service");
const { announceReview } = require("../../telegram/review-message");

// Answers with what `work` gives, or with its error in words a visitor may read.
const answer = (work) => async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    return res.status(200).json(await work(req));
  } catch (error) {
    if (!error.statusCode) console.error("Reviews failed:", error.message);
    return res.status(error.statusCode || 500).json({ errorMessage: error.statusCode ? error.message : "Chưa làm được, bạn thử lại sau ít phút." });
  }
};

const save = async (order, { params, body }) => {
  const { review, announced } = await reviews.saveReview(order, params.productId, body);
  announceReview(announced);
  return review;
};

const reviewsController = {
  ofProduct: answer((req) => reviews.reviewsOfProduct(req.params.productId, req.query.skip)),
  // With the private link of the order.
  ofLink: answer(async (req) => reviews.reviewsOfOrder(await reviews.orderByKey(req.params.key))),
  saveByLink: answer(async (req) => save(await reviews.orderByKey(req.params.key), req)),
  // With the account that placed the order.
  ofMine: answer(async (req) => reviews.reviewsOfOrder(await reviews.orderOfUser(req.params.orderId, req.user))),
  saveMine: answer(async (req) => save(await reviews.orderOfUser(req.params.orderId, req.user), req)),
  list: answer((req) => reviews.listForAdmin(req.query.status, req.query.page)),
  moderate: answer((req) => reviews.moderate(req.params.id, req.body)),
  reply: answer((req) => reviews.replyTo(req.params.id, req.body?.text)),
};

module.exports = reviewsController;
