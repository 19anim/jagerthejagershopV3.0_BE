const crypto = require("crypto");
const orderModel = require("../model/order.model");

// The Tết card that goes with an order bought as a gift. It is only digital: a private link shows it, and the link
// knows nothing else about the order.
const DESIGNS = ["mai", "song", "lan"];
const LIMITS = { to: 40, from: 40, wish: 240 };
const MAX_LINES = 6;
const CARD_KEY = /^[\w-]{16}$/;
// Control characters, and the ones that hide or turn round the text after them.
const HIDDEN = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g;

const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const newCardKey = () => crypto.randomBytes(12).toString("base64url");

const cleanLine = (value) => (typeof value === "string" ? value.normalize("NFC").replace(HIDDEN, " ").replace(/\s+/g, " ").trim() : "");
const cleanWish = (value) =>
  (typeof value === "string" ? value.replace(/\r\n?/g, "\n").split("\n") : []).map(cleanLine).filter(Boolean).join("\n");

// What the buyer wrote, ready to be saved with the order, or null for an order without a card.
const readGift = (raw) => {
  if (raw === undefined || raw === null) return null;
  const gift = { to: cleanLine(raw.to), from: cleanLine(raw.from), wish: cleanWish(raw.wish) };
  if (!gift.to || !gift.from || !gift.wish) throw fail(400, "Thiệp cần có tên người nhận, tên người gửi và lời chúc.");
  if (Object.keys(LIMITS).some((name) => gift[name].length > LIMITS[name]) || gift.wish.split("\n").length > MAX_LINES) {
    throw fail(400, `Thiệp chỉ vừa tên ${LIMITS.to} ký tự và lời chúc ${LIMITS.wish} ký tự, tối đa ${MAX_LINES} dòng.`);
  }
  if (!DESIGNS.includes(raw.design)) throw fail(400, "Mẫu thiệp không hợp lệ.");
  // The giver, when the goods go straight to the receiver: the shop's call must not spoil the surprise.
  const phone = typeof raw.phone === "string" ? raw.phone.replace(/[\s.-]/g, "") : "";
  if (phone && !/^\+?\d{9,12}$/.test(phone)) throw fail(400, "Số điện thoại của người tặng chưa đúng.");
  return { ...gift, design: raw.design, ...(phone && { phone: phone.replace("+", "") }), key: newCardKey() };
};

// The lunar year the card is for. Nobody orders a card for the year that is nearly over.
const cardYear = (date) => {
  const vietnam = new Date(new Date(date).getTime() + 7 * 3600000);
  return vietnam.getUTCFullYear() + (vietnam.getUTCMonth() >= 9 ? 1 : 0);
};

// Only what is written on the card: no order, no phone number, no address.
const showCard = async (key) => {
  const order = CARD_KEY.test(String(key)) && (await orderModel.findOne({ "gift.key": String(key) }).select("gift createdAt").lean());
  if (!order) throw fail(404, "Không tìm thấy tấm thiệp này.");
  const { to, from, wish, design } = order.gift;
  return { to, from, wish, design, year: cardYear(order.createdAt) };
};

module.exports = { DESIGNS, LIMITS, cleanLine, cleanWish, readGift, showCard, cardYear };
