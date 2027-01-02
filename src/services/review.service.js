const mongoose = require("mongoose");
const reviewModel = require("../model/review.model");
const orderModel = require("../model/order.model");
const { TRACKING_KEY, orderCode } = require("./orderStatus.service");
const { cleanName } = require("./challenge.service");
const { cleanWish: cleanText } = require("./gift.service");
const { fail, DAY_MS } = require("./voucher.service");

// Reviews by people who really bought: always written through a delivered order, one for each product in it. The shop
// reads each one before it is public. The stars play no part in that: nothing here sorts, marks or filters by them.
const EDIT_DAYS = 30;
const MAX_VERSIONS = 10;
const MAX_PER_HOUR = 30; // for one order, whatever it holds
const HOUR_MS = 3600000;
const LIMITS = { name: 30, text: 600, reply: 600 };
const PAGE_SIZE = 10;
const ADMIN_PAGE_SIZE = 20;
const STATUSES = ["PENDING", "APPROVED", "HIDDEN"];
// The only reasons to keep a review off the page. Being unhappy is not one of them.
const HIDE_REASONS = ["SPAM", "ABUSE", "PRIVATE", "OFF_TOPIC"];
const DUPLICATE_KEY = 11000;

const isId = (id) => typeof id === "string" && /^[a-f0-9]{24}$/.test(id);
const wholeFrom = (least, value) => (Number.isInteger(Number(value)) ? Math.max(Number(value), least) : least);

// One order, found by its private link or by its own buyer's account.
const loadOrder = (filter) =>
  orderModel.findOne(filter).select("status items userName").populate("status").populate({ path: "items.item", select: "name vol image" }).lean();
const orderByKey = async (key) => {
  const order = typeof key === "string" && TRACKING_KEY.test(key) && (await loadOrder({ trackingKey: key }));
  if (!order) throw fail(404, "Không tìm thấy đơn hàng.");
  return order;
};
const orderOfUser = async (orderId, user) => {
  const order = isId(orderId) && (await loadOrder({ _id: orderId }));
  if (!order || order.userName !== user.userName) throw fail(404, "Không tìm thấy đơn hàng.");
  // Orders typed into the Telegram bot belong to the admin's account: their buyers have the private link.
  if (user.roles?.some(({ role }) => role === "ADMIN")) throw fail(403, "Tài khoản quản trị không viết đánh giá.");
  return order;
};
const isDelivered = ({ status }) => status?.[0]?.statusName === "COMPLETED";

const editUntil = ({ createdAt }) => new Date(new Date(createdAt).getTime() + EDIT_DAYS * DAY_MS);
const canChange = (review, now) => editUntil(review) > now && review.version < MAX_VERSIONS;
const own = (review, now) => {
  const { stars, name, text, status, hideReason, reply, writtenAt } = review;
  return { stars, name, text, status, hideReason, reply, writtenAt, editUntil: editUntil(review), canChange: canChange(review, now) };
};

// The products of an order with what its buyer wrote so far. Empty until the order is delivered.
const reviewsOfOrder = async (order, now = new Date()) => {
  if (!isDelivered(order)) return { isDelivered: false, items: [] };
  const written = await reviewModel.find({ order: order._id }).lean();
  const byProduct = new Map(written.map((review) => [String(review.product), review]));
  const products = new Map(order.items.filter(({ item }) => item).map(({ item }) => [String(item._id), item]));
  return {
    isDelivered: true,
    items: [...products].map(([id, product]) => ({ product, review: byProduct.has(id) ? own(byProduct.get(id), now) : null })),
  };
};

const isTooLong = (text, limit) => [...text].length > limit;
// A phone number in any spelling, an email address or a link.
const CONTACT = /(?:\+?\d[\s.-]?){9,}|https?:|www\.|\S@\S+\.\S/i;

const readReview = (body) => {
  const { stars, name: typed, text: written } = body || {};
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) throw fail(400, "Bạn chọn từ 1 đến 5 sao nhé.");
  const name = cleanName(typed, LIMITS.name);
  if (!/\p{L}/u.test(name)) throw fail(400, "Bạn điền một biệt danh nhé, không cần tên thật.");
  const text = cleanText(written);
  if (isTooLong(text, LIMITS.text)) throw fail(400, `Đánh giá tối đa ${LIMITS.text} ký tự.`);
  if (CONTACT.test(text)) throw fail(400, "Đừng ghi số điện thoại, email hoặc đường link, vì ai cũng đọc được đánh giá.");
  return { stars, name, text };
};

// How often each order wrote in this hour. Kept in memory: one server runs the shop.
const wrote = new Map();
const countOne = (order, now) => {
  const at = now.getTime();
  const id = String(order._id);
  if (wrote.size > 5000) for (const [one, { from }] of wrote) if (at - from > HOUR_MS) wrote.delete(one);
  const mine = wrote.get(id);
  if (!mine || at - mine.from > HOUR_MS) wrote.set(id, { from: at, n: 1 });
  else if (mine.n >= MAX_PER_HOUR) throw fail(429, "Bạn gửi nhiều lần quá. Chờ một lát rồi thử lại nhé.");
  else mine.n += 1;
};

/**
 * Writes or changes the review of one product. A changed review leaves the page until the shop has read it again.
 * `announced` is what the shop should be told, or null when nothing changed.
 */
const saveReview = async (order, productId, body, now = new Date()) => {
  if (!isDelivered(order)) throw fail(409, "Đơn giao xong thì bạn mới đánh giá được.");
  const product = order.items.map(({ item }) => item).find((item) => item && String(item._id) === productId);
  if (!product) throw fail(404, "Đơn này không có sản phẩm đó.");
  const written = readReview(body);
  countOne(order, now);

  const same = { order: order._id, product: product._id };
  const old = await reviewModel.findOne(same).lean();
  let saved;
  if (!old) {
    try {
      saved = (await reviewModel.create({ ...same, ...written, writtenAt: now })).toObject();
    } catch (error) {
      if (error.code === DUPLICATE_KEY) throw fail(409, "Đánh giá này vừa được gửi rồi. Bạn tải lại trang để xem.");
      throw error;
    }
  } else {
    if (["stars", "name", "text"].every((field) => old[field] === written[field])) return { review: own(old, now), announced: null };
    if (!canChange(old, now)) throw fail(409, `Đánh giá chỉ sửa được trong ${EDIT_DAYS} ngày và không quá ${MAX_VERSIONS - 1} lần.`);
    const change = { $set: { ...written, status: "PENDING", hideReason: null, writtenAt: now }, $inc: { version: 1 } };
    saved = await reviewModel.findOneAndUpdate({ _id: old._id, version: old.version }, change, { new: true }).lean();
    if (!saved) throw fail(409, "Đánh giá này vừa được sửa ở nơi khác. Bạn tải lại trang để xem.");
  }
  return { review: own(saved, now), announced: { review: saved, product, code: orderCode(order) } };
};

// For products that have any: how many public reviews, and their average as it is shown, with one decimal.
const ratingsOf = async (productIds) => {
  const rows = await reviewModel.aggregate([
    { $match: { status: "APPROVED", product: { $in: productIds.map((id) => new mongoose.Types.ObjectId(String(id))) } } },
    { $group: { _id: "$product", count: { $sum: 1 }, average: { $avg: "$stars" } } },
  ]);
  return new Map(rows.map(({ _id, count, average }) => [String(_id), { count, average: Math.round(average * 10) / 10 }]));
};
// Products without reviews stay as they are, and a shop without ratings is better than no shop.
const withRatings = async (products) => {
  if (products.length === 0) return products;
  try {
    const ratings = await ratingsOf(products.map(({ _id }) => _id));
    return products.map((product) => (ratings.has(String(product._id)) ? { ...product, rating: ratings.get(String(product._id)) } : product));
  } catch (error) {
    console.error("Ratings not loaded:", error.message);
    return products;
  }
};

// What everybody may read about one product, newest first. Nothing about the order or who placed it.
const reviewsOfProduct = async (productId, skip) => {
  if (!isId(productId)) throw fail(404, "Không tìm thấy sản phẩm.");
  const [ratings, found] = await Promise.all([
    ratingsOf([productId]),
    reviewModel.find({ product: productId, status: "APPROVED" }).sort({ writtenAt: -1, _id: 1 }).skip(wholeFrom(0, skip)).limit(PAGE_SIZE + 1).lean(),
  ]);
  return {
    rating: ratings.get(productId) || null,
    reviews: found.slice(0, PAGE_SIZE).map(({ _id, stars, name, text, reply, writtenAt }) => ({ _id, stars, name, text, reply, writtenAt })),
    hasMore: found.length > PAGE_SIZE,
  };
};

const forAdmin = ({ _id, order, product, stars, name, text, status, hideReason, reply, version, writtenAt }) => ({
  _id, stars, name, text, status, hideReason, reply, version, writtenAt,
  product: product && { _id: product._id, name: product.name, vol: product.vol },
  order: { _id: order, code: orderCode({ _id: order }) },
});
const PRODUCT = { path: "product", select: "name vol" };

// For the shop, in the order they came: those waiting start with the oldest, the others with the newest.
const listForAdmin = async (status = "PENDING", page = 1) => {
  if (!STATUSES.includes(status)) throw fail(400, "Trạng thái đánh giá không hợp lệ.");
  const at = wholeFrom(1, page);
  const [found, ...totals] = await Promise.all([
    reviewModel.find({ status }).sort({ writtenAt: status === "PENDING" ? 1 : -1, _id: 1 }).skip((at - 1) * ADMIN_PAGE_SIZE).limit(ADMIN_PAGE_SIZE).populate(PRODUCT).lean(),
    ...STATUSES.map((one) => reviewModel.countDocuments({ status: one })),
  ]);
  const counts = Object.fromEntries(STATUSES.map((one, i) => [one, totals[i]]));
  return { reviews: found.map(forAdmin), counts, page: at, pages: Math.max(1, Math.ceil(counts[status] / ADMIN_PAGE_SIZE)) };
};

const changeForAdmin = async (id, filter, set) => {
  const saved = isId(id) && (await reviewModel.findOneAndUpdate({ _id: id, ...filter }, { $set: set }, { new: true }).populate(PRODUCT).lean());
  if (saved) return forAdmin(saved);
  if (!isId(id) || !(await reviewModel.exists({ _id: id }))) throw fail(404, "Không tìm thấy đánh giá.");
  throw fail(409, "Khách vừa sửa đánh giá này. Bạn tải lại để đọc bản mới.");
};

/** Puts a review on the page or takes it off. `version` is the one the shop has read. */
const moderate = async (id, { status, version, reason } = {}) => {
  if (!["APPROVED", "HIDDEN"].includes(status) || !Number.isInteger(version)) throw fail(400, "Yêu cầu không hợp lệ.");
  if (status === "HIDDEN" && !HIDE_REASONS.includes(reason)) throw fail(400, "Bạn chọn lý do ẩn. Khách chê không phải là lý do.");
  return changeForAdmin(id, { version }, { status, hideReason: status === "HIDDEN" ? reason : null });
};
const replyTo = async (id, text) => {
  const reply = cleanText(text);
  if (isTooLong(reply, LIMITS.reply)) throw fail(400, `Câu trả lời tối đa ${LIMITS.reply} ký tự.`);
  return changeForAdmin(id, {}, { reply });
};

module.exports = { EDIT_DAYS, MAX_VERSIONS, MAX_PER_HOUR, LIMITS, HIDE_REASONS, orderByKey, orderOfUser, reviewsOfOrder, saveReview, withRatings, reviewsOfProduct, listForAdmin, moderate, replyTo };
