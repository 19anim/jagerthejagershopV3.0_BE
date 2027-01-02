const crypto = require("crypto");
const { orderCode, trackingUrl } = require("../services/orderStatus.service");
const { deliveryDayText } = require("../services/schedule.service");

// The message the shop gets for an order, and the buttons under it that move the order along.
const PAY_LATER = "TO_ARRANGE";
const PAYMENTS = { CASH: "tiền mặt", TRANSFER_TECHCOMBANK: "chuyển khoản Techcombank", TRANSFER_MOMO: "chuyển khoản Momo" };
const SLOW_HOURS = 4;

const STATUS_TEXT = {
  CREATED: "Chờ xác nhận", CONFIRMED: "Đã xác nhận", PAID: "Đã nhận tiền", SHIPPING: "Đang giao", COMPLETED: "Hoàn tất", CANCELLED: "Đã hủy",
};
// What may follow each status. Some buyers pay on the way, so an order can be sent before it is paid.
const NEXT = {
  CREATED: ["CONFIRMED"], CONFIRMED: ["PAID", "SHIPPING"], PAID: ["SHIPPING"], SHIPPING: ["COMPLETED"], COMPLETED: [], CANCELLED: [],
};
const STATUS_LINE = "\n\nTrạng thái: ";

const vnTime = (date) => date.toLocaleTimeString("en-GB", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit" });

const sendWith = ({ shippingMethod, shippingGrams, deliveryDay }, now) => {
  if (deliveryDay) return "Grab, gọi xe theo giờ hẹn ở trên";
  if (shippingMethod === "GRAB") return "Grab giao nhanh";
  if (shippingMethod === "GRAB_4H") return `Grab 4 tiếng, giao trước ${vnTime(new Date(now.getTime() + SLOW_HOURS * 3600000))}`;
  if (shippingMethod === "GHN") return `GHN, khoảng ${(shippingGrams / 1000).toFixed(1).replace(".", ",")} kg`;
  return null;
};

// What the shop has to know about a gift. Each on its own line, so nothing a buyer writes can look like another line.
const giftLines = ({ gift }) =>
  gift
    ? ["", "QUÀ TẶNG, khách tự gửi thiệp Tết điện tử (shop không cần in)", `Thiệp gửi: ${gift.to}`, `Người tặng: ${gift.from}`, `Lời chúc: ${gift.wish.replace(/\n/g, " / ")}`]
    : [];

// Combos and quantity prices. The bottles themselves are in the list above, so the shop packs from that.
const offerLines = ({ offers = [] }) =>
  offers.map(({ kind, name, count, from, saving }) =>
    `${kind === "COMBO" ? `${/^combo\s/i.test(name) ? "" : "Combo "}${name}${count > 1 ? ` x${count}` : ""}` : `Giá từ ${from} chai, ${name}`}: -${saving.toLocaleString("vi-VN")} VNĐ`);

const colorText = ({ color, needsColor }) => (color ? `, màu ${color}` : needsColor ? ", CHƯA CHỌN MÀU" : "");

const orderMessage = (order, lines, now = new Date()) => {
  const { userName, isGuess, total, paymentMethod, receipentName, phoneNumber, address, ward, city, source, trackingKey, gift, deliveryDay } = order;
  const { shippingFee, shippingPending, discountType, discountValue, voucherCode, voucherDiscount } = order;
  const by = sendWith(order, now);
  const isWeb = source === "WEB";
  return [
    `Đơn mới #${orderCode(order)}${isWeb ? ` (${isGuess ? "khách vãng lai" : `tài khoản ${userName}`})` : " (tạo từ Telegram)"}`,
    deliveryDay && `HẸN GIAO: ${deliveryDayText(deliveryDay)}`,
    ...lines.map((line) => `${line.quantity} x ${line.name}${colorText(line)}`),
    ...offerLines(order),
    "",
    `Tổng: ${total} VNĐ`,
    shippingPending ? "Phí giao: CHƯA TÍNH, cần báo cho khách" : shippingFee > 0 && `Trong đó phí giao: ${shippingFee.toLocaleString("vi-VN")} VNĐ`,
    discountType && `Giảm giá: ${discountType === "PERCENT" ? `${discountValue}%` : `${discountValue.toLocaleString("vi-VN")} VNĐ`}`,
    voucherCode && `Mã ${voucherCode}: -${voucherDiscount.toLocaleString("vi-VN")} VNĐ`,
    paymentMethod === PAY_LATER ? "CHƯA THANH TOÁN, hẹn cách trả với khách" : `Thanh toán: ${PAYMENTS[paymentMethod] || paymentMethod}`,
    isWeb && "",
    isWeb && gift?.phone && `Gọi người tặng: ${gift.from} ${gift.phone}`,
    isWeb && (gift?.phone ? `Người nhận hàng (đừng gọi trước, để giữ bất ngờ): ${receipentName} ${phoneNumber}` : `Gọi khách: ${receipentName} ${phoneNumber}`),
    isWeb && `Địa chỉ: ${[address, ward, city].filter(Boolean).join(", ")}`,
    by && `Cách giao: ${by}`,
    ...giftLines(order),
    trackingKey && `\nLink theo dõi để gửi khách:\n${trackingUrl(trackingKey)}`,
  ].filter((line) => typeof line === "string").join("\n");
};

// The signature is only ever seen in the shop's chat, so a press cannot be made up by someone who knows an order id.
const sign = (orderId) => crypto.createHmac("sha256", `${process.env.ACCESS_TOKEN_SECRET}:order-buttons`).update(String(orderId)).digest("hex").slice(0, 16);
const button = (text, orderId, action) => ({ text, callback_data: `os:${orderId}:${action}:${sign(orderId)}` });

const readPress = (data) => {
  const [, orderId, action, signature] = String(data).match(/^os:([a-f0-9]{24}):([A-Z_]+):([a-f0-9]{16})$/) || [];
  if (!orderId || !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(sign(orderId)))) return null;
  return { orderId, action };
};

const orderButtons = (order, status) => {
  const { _id, shippingMethod, carrierCode } = order;
  const rows = [NEXT[status].map((next) => button(STATUS_TEXT[next], _id, next))];
  if (shippingMethod === "GHN" && ["PAID", "SHIPPING"].includes(status)) rows.push([button(carrierCode ? "Sửa mã vận đơn" : "Nhập mã vận đơn GHN", _id, "CODE")]);
  if (!["COMPLETED", "CANCELLED"].includes(status)) rows.push([button("Hủy đơn", _id, "ASK")]);
  return { inline_keyboard: rows.filter((row) => row.length > 0) };
};
const cancelButtons = ({ _id }) => ({ inline_keyboard: [[button("Chắc chắn hủy", _id, "CANCELLED"), button("Không hủy", _id, "BACK")]] });

// The message again with where the order is now under it.
const withStatus = (text, { carrierCode }, status, now = new Date()) =>
  `${text.split(STATUS_LINE)[0]}${STATUS_LINE}${STATUS_TEXT[status]} (${vnTime(now)})${carrierCode ? `\nMã vận đơn: ${carrierCode}` : ""}`;

module.exports = { PAY_LATER, STATUS_TEXT, NEXT, offerLines, orderMessage, readPress, orderButtons, cancelButtons, withStatus };
