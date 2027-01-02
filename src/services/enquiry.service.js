const TelegramBot = require("node-telegram-bot-api");
const { DAY_MS, dayKey } = require("../utils/vnTime.utils");
const { cleanLine } = require("./gift.service");
const { fail } = require("./voucher.service");

// A company or a party that needs many bottles. It is not an order: it goes to the shop's chat and the shop calls.
// Nothing is stored here, so the buyer is told at once when the chat did not get it.
const LIMITS = { name: 60, note: 300 };
const MAX_BOTTLES = 10000;
const MAX_DAYS = 366;
const HOUR_MS = 3600000;
// In one hour. The last one keeps the shop's chat usable when somebody sends from many addresses.
const PER_HOUR = { address: 3, phone: 3, all: 30 };
const CALL = "Bạn gọi shop giúp nhé, số ở cuối trang.";

const readEnquiry = (body, now = new Date()) => {
  const name = cleanLine(body?.name);
  const phone = typeof body?.phone === "string" ? body.phone.replace(/[\s.-]/g, "") : "";
  const note = cleanLine(body?.note);
  const { quantity, day } = body || {};
  if (!name || name.length > LIMITS.name) throw fail(400, `Vui lòng nhập tên, tối đa ${LIMITS.name} ký tự.`);
  if (!/^\+?\d{9,12}$/.test(phone)) throw fail(400, "Số điện thoại chưa đúng.");
  if (typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < 1 || quantity > MAX_BOTTLES) throw fail(400, `Số chai phải từ 1 đến ${MAX_BOTTLES.toLocaleString("vi-VN")}.`);
  const isDay = typeof day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day)) && new Date(day).toISOString().startsWith(day);
  if (!isDay || day < dayKey(now) || day > dayKey(new Date(now.getTime() + MAX_DAYS * DAY_MS))) throw fail(400, "Chọn ngày cần hàng từ hôm nay trở đi, trong vòng một năm.");
  if (note.length > LIMITS.note) throw fail(400, `Ghi chú tối đa ${LIMITS.note} ký tự.`);
  return { name, phone, quantity, day, note };
};

const enquiryMessage = ({ name, phone, quantity, day, note }) =>
  [
    "HỎI MUA SỐ LƯỢNG LỚN (chưa phải đơn hàng)",
    `Số chai: ${quantity.toLocaleString("vi-VN")}`,
    `Cần ngày: ${day.split("-").reverse().join("/")}`,
    note && `Ghi chú: ${note}`,
    "",
    `Gọi khách: ${name} ${phone}`,
  ].filter((line, i) => line || i === 4).join("\n");

// Kept in memory: one server runs the shop.
let sent = [];
const countOne = ({ address, phone }, now) => {
  sent = sent.filter(({ at }) => now - at < HOUR_MS);
  const number = phone.replace(/^(\+?84|0)/, "");
  const tooMany =
    sent.filter((one) => one.address === address).length >= PER_HOUR.address ||
    sent.filter((one) => one.number === number).length >= PER_HOUR.phone ||
    sent.length >= PER_HOUR.all;
  if (tooMany) throw fail(429, `Shop vừa nhận nhiều yêu cầu. ${CALL}`);
  const mine = { address, number, at: now };
  sent.push(mine);
  return () => { sent = sent.filter((one) => one !== mine); };
};

const sendBulkEnquiry = async (body, { address = "", now = Date.now() } = {}) => {
  const enquiry = readEnquiry(body, new Date(now));
  const { TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID_1 } = process.env;
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID_1) throw fail(503, `Chưa gửi được yêu cầu. ${CALL}`);
  const undo = countOne({ address, phone: enquiry.phone }, now);
  try {
    await new TelegramBot(TELEGRAM_BOT_TOKEN).sendMessage(TELEGRAM_CHAT_ID_1, enquiryMessage(enquiry), { disable_web_page_preview: true });
  } catch (error) {
    undo();
    console.error("Telegram bulk enquiry failed:", error.message);
    throw fail(502, `Chưa gửi được yêu cầu. ${CALL}`);
  }
  return { ok: true };
};

module.exports = { PER_HOUR, readEnquiry, enquiryMessage, sendBulkEnquiry };
