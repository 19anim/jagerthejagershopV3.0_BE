const TelegramBot = require("node-telegram-bot-api");
const { SHOP_URL } = require("../services/orderStatus.service");

// A receiver did not like what a free card says. The shop reads it and decides.
const cardReportMessage = ({ to, from, wish, status, reports }) =>
  [
    status === "HIDDEN" ? `Thiệp miễn phí bị ${reports} người báo xấu, web đã tạm gỡ` : "Có người báo xấu một tấm thiệp miễn phí",
    `Gửi: ${to}`,
    `Lời chúc: ${wish.replace(/\n/g, " / ")}`,
    `Người gửi: ${from}`,
  ].join("\n");

const announceCardReport = (card) => {
  if (!card || !process.env.TELEGRAM_BOT_TOKEN || !process.env.TELEGRAM_CHAT_ID_1) return;
  const buttons = { inline_keyboard: [[{ text: "Xem và xử lý", url: `${SHOP_URL}/admin/cards${card.status === "HIDDEN" ? "?tab=HIDDEN" : ""}` }]] };
  new TelegramBot(process.env.TELEGRAM_BOT_TOKEN)
    .sendMessage(process.env.TELEGRAM_CHAT_ID_1, cardReportMessage(card), { reply_markup: buttons, disable_web_page_preview: true })
    .catch((error) => console.error("Telegram card report failed:", error.message));
};

module.exports = { cardReportMessage, announceCardReport };
