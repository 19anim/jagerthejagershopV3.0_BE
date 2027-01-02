const crypto = require("crypto");
const TelegramBot = require("node-telegram-bot-api");
const { SHOP_URL } = require("../services/orderStatus.service");
const { moderate } = require("../services/review.service");

// The message the shop gets for a review. It looks the same for one star and for five.
const reviewMessage = ({ review, product, code }) =>
  [
    `${review.version > 1 ? "Khách sửa đánh giá" : "Đánh giá mới"}, đơn #${code}`,
    `${product.name}: ${review.stars}/5 sao`,
    `${review.name}: ${review.text ? review.text.replace(/\n/g, " / ") : "(không viết gì thêm)"}`,
    "",
    "Chưa hiện trên web. Khen hay chê đều nên đăng, chỉ ẩn khi là rác, chửi bới, lạc đề hoặc lộ thông tin riêng.",
  ].join("\n");

// Only ever seen in the shop's chat. The version is part of it: a later change needs its own approval.
const sign = (id, version) => crypto.createHmac("sha256", `${process.env.ACCESS_TOKEN_SECRET}:review-buttons`).update(`${id}:${version}`).digest("hex").slice(0, 16);
const reviewButtons = ({ _id, version }) => ({
  inline_keyboard: [
    [{ text: "Đăng lên web", callback_data: `rv:${_id}:${version}:${sign(_id, version)}` }],
    [{ text: "Ẩn hoặc trả lời", url: `${SHOP_URL}/admin/reviews` }],
  ],
});

const announceReview = (announced) => {
  if (!announced || !process.env.TELEGRAM_BOT_TOKEN || !process.env.TELEGRAM_CHAT_ID_1) return;
  new TelegramBot(process.env.TELEGRAM_BOT_TOKEN)
    .sendMessage(process.env.TELEGRAM_CHAT_ID_1, reviewMessage(announced), { reply_markup: reviewButtons(announced.review), disable_web_page_preview: true })
    .catch((error) => console.error("Telegram review notification failed:", error.message));
};

const readPress = (data) => {
  const [, id, version, signature] = String(data).match(/^rv:([a-f0-9]{24}):(\d{1,4}):([a-f0-9]{16})$/) || [];
  if (!id || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(sign(id, version)))) return null;
  return { id, version: Number(version) };
};

// A press on "Đăng lên web". Returns false when it is not one.
const handleReviewPress = async (bot, { id: queryId, data, message }) => {
  if (!String(data).startsWith("rv:")) return false;
  const answer = (text, isAlert = false) => bot.answerCallbackQuery(queryId, { text, show_alert: isAlert }).catch(() => {});
  const press = readPress(data);
  if (!press || !message) {
    await answer("Nút này không dùng được nữa.");
    return true;
  }
  try {
    await moderate(press.id, { status: "APPROVED", version: press.version });
    const manage = { inline_keyboard: [[{ text: "Đã đăng. Ẩn hoặc trả lời", url: `${SHOP_URL}/admin/reviews?status=APPROVED` }]] };
    await bot.editMessageReplyMarkup(manage, { chat_id: message.chat.id, message_id: message.message_id }).catch(() => {}); // it is public already
    await answer("Đã đăng lên web.");
  } catch (error) {
    if (!error.statusCode) console.error("Telegram review press failed:", error.message);
    await answer(error.statusCode ? error.message : "Chưa đăng được, bạn thử lại.", true);
  }
  return true;
};

module.exports = { reviewMessage, reviewButtons, announceReview, handleReviewPress };
