const orderModel = require("../model/order.model");
const { orderCode, setOrderStatus, setCarrierCode } = require("../services/orderStatus.service");
const { STATUS_TEXT, NEXT, readPress, orderButtons, cancelButtons, withStatus } = require("./order-message");

const PROMPT = "Mã vận đơn GHN của đơn #";
const PROMPT_LIFE_MS = 30 * 60000;
// The questions for a parcel number still waiting for an answer: "<chat>:<question>" -> the order's message.
const waiting = new Map();

const statusOf = (order) => order.status?.[0]?.statusName || "CREATED";

const show = (bot, { chatId, messageId, text }, order) => {
  const status = statusOf(order);
  return bot
    .editMessageText(withStatus(text, order, status), { chat_id: chatId, message_id: messageId, reply_markup: orderButtons(order, status), disable_web_page_preview: true })
    .catch((error) => console.error("Telegram order message not updated:", error.message)); // the order itself has changed already
};

// A press on a button under an order. Returns false when it is not one.
const handleOrderPress = async (bot, { id, data, message }) => {
  if (!String(data).startsWith("os:")) return false;
  const answer = (text, isAlert = false) => bot.answerCallbackQuery(id, { text, show_alert: isAlert }).catch(() => {});
  const press = readPress(data);
  if (!press || !message) {
    await answer("Nút này không dùng được nữa.");
    return true;
  }
  const { orderId, action } = press;
  const place = { chatId: message.chat.id, messageId: message.message_id, text: message.text || "" };
  try {
    const order = await orderModel.findById(orderId).populate("status");
    if (!order) {
      await answer("Không tìm thấy đơn hàng.", true);
      return true;
    }
    const status = statusOf(order);
    const isOpen = !["COMPLETED", "CANCELLED"].includes(status);
    if (action === "ASK" && isOpen) {
      await bot.editMessageReplyMarkup(cancelButtons(order), { chat_id: place.chatId, message_id: place.messageId });
      await answer("Hủy đơn sẽ trả hàng về kho.");
    } else if (action === "CODE" && isOpen) {
      const question = await bot.sendMessage(place.chatId, `${PROMPT}${orderCode(order)}? Trả lời tin này bằng mã vận đơn.`, { reply_markup: { force_reply: true } });
      const now = Date.now();
      for (const [key, { until }] of waiting) if (until < now) waiting.delete(key);
      waiting.set(`${place.chatId}:${question.message_id}`, { ...place, orderId, until: now + PROMPT_LIFE_MS });
      await answer();
    } else if (NEXT[status].includes(action) || (action === "CANCELLED" && isOpen)) {
      const moved = await setOrderStatus(orderId, action);
      await show(bot, place, moved);
      await answer(`Đơn #${orderCode(moved)}: ${STATUS_TEXT[action]}`);
    } else {
      // An old button, or "keep the order": show where the order really is.
      await show(bot, place, order);
      await answer(`Đơn #${orderCode(order)}: ${STATUS_TEXT[status]}`);
    }
  } catch (error) {
    console.error("Telegram order press failed:", error.message);
    await answer(error.statusCode ? error.message : "Chưa cập nhật được, bạn thử lại.", true);
  }
  return true;
};

// The answer to a question for a parcel number. Returns false when the message is not one.
const handleCarrierReply = async (bot, { chat, text, reply_to_message: question }) => {
  if (!question?.text?.startsWith(PROMPT)) return false;
  const key = `${chat.id}:${question.message_id}`;
  const place = waiting.get(key);
  if (!place || place.until < Date.now()) {
    await bot.sendMessage(chat.id, "Câu hỏi này đã hết hạn. Bạn bấm lại nút \"Nhập mã vận đơn GHN\" dưới đơn hàng.");
    return true;
  }
  try {
    const order = await setCarrierCode(place.orderId, text);
    waiting.delete(key);
    await show(bot, place, order);
    await bot.sendMessage(chat.id, `Đã lưu mã vận đơn ${order.carrierCode} cho đơn #${orderCode(order)}.`);
  } catch (error) {
    if (!error.statusCode) console.error("Saving the parcel number failed:", error.message);
    await bot.sendMessage(chat.id, error.statusCode ? `${error.message} Bạn trả lời lại tin trên.` : "Chưa lưu được, bạn thử lại.");
  }
  return true;
};

module.exports = { handleOrderPress, handleCarrierReply };
