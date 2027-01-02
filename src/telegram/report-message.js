const { STATUS_TEXT } = require("./order-message");
const { deliveryDayText } = require("../services/schedule.service");

// The answer to /baocao: how the shop is doing and what is waiting, short enough for a phone.
const MAX_LINES = 5;
const WHEN = { LATE: "TRỄ HẸN", TODAY: "hôm nay", TOMORROW: "ngày mai" };
const SITE = process.env.SHOP_URL || "https://jagerthejagershop.netlify.app";

const money = (amount) => `${amount.toLocaleString("vi-VN")}đ`;
const inVietnam = (date, options) => date.toLocaleString("en-GB", { timeZone: "Asia/Ho_Chi_Minh", ...options });
const ago = (ms) => {
  const minutes = Math.max(Math.floor(ms / 60000), 0);
  if (minutes < 60) return `${minutes} phút`;
  return minutes < 2880 ? `${Math.floor(minutes / 60)} giờ` : `${Math.floor(minutes / 1440)} ngày`;
};

const LABELS = {
  today: ["Hôm nay", "Hôm qua tới giờ này"],
  "7d": ["7 ngày qua", "7 ngày trước đó"],
  month: ["Tháng này", "Tháng trước tới lúc này"],
};
const sold = ({ orders, money: total }) => (orders ? `${orders} đơn, ${money(total)}` : "chưa có đơn");
const periodLines = ({ key, before, cancelled, ...now }) => [
  `${LABELS[key][0]}: ${sold(now)}${cancelled.orders ? ` (hủy ${cancelled.orders})` : ""}`,
  `   ${LABELS[key][1]}: ${sold(before)}`,
];

const why = ({ reasons, since, createdAt, dueAt, status }, now) => [
  reasons.includes("SLOW") && `giao 4 tiếng, ${dueAt > now ? `còn ${ago(dueAt - now)}` : `trễ ${ago(now - dueAt)}`}`,
  reasons.includes("CALL") && `chờ gọi ${ago(now - createdAt)}`,
  reasons.includes("FEE") && "chưa báo phí giao",
  reasons.includes("STUCK") && `${STATUS_TEXT[status] || status} ${since ? `đã ${ago(now - since)}` : `(đặt ${ago(now - createdAt)} trước)`}`,
].filter(Boolean).join("; ");

const list = (rows, all, line) => [...rows.slice(0, MAX_LINES).map(line), ...(all > MAX_LINES ? [`… và ${all - MAX_LINES} mục nữa`] : [])];

const reportMessage = ({ now, todo, periods }) => {
  const { stock, old, orders, count, due } = todo;
  const waiting = [
    ...list(orders, count, (order) => `• #${order.code}: ${why(order, now)}`),
    ...list(stock, stock.length, ({ name, stock: left }) => `• ${left ? `Còn ${left}` : "Hết hàng"}: ${name}`),
    ...(old.count ? [`• ${old.count} đơn quá 30 ngày chưa đóng`] : []),
  ];
  return [
    `Báo cáo lúc ${inVietnam(now, { hour: "2-digit", minute: "2-digit" })} ngày ${inVietnam(now, { day: "2-digit", month: "2-digit" })}`,
    "",
    ...periods.flatMap(periodLines),
    "",
    ...(due.length
      ? ["Hẹn giao:", ...list(due, due.length, ({ code, when, status, deliveryDay }) => `• #${code}: ${WHEN[when]}, ${deliveryDayText(deliveryDay)}, ${STATUS_TEXT[status] || status}`), ""]
      : []),
    waiting.length ? "Cần làm ngay:" : "Không có việc nào đang chờ.",
    ...waiting,
    "",
    "Không tính đơn đã hủy. Tiền là tổng trên đơn, gồm phí giao đã tính.",
    `Xem đủ: ${SITE}/admin`,
  ].join("\n");
};

module.exports = { reportMessage };
