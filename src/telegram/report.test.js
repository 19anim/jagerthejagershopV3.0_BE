const test = require("node:test");
const assert = require("node:assert/strict");
Object.assign(process.env, { ACCESS_TOKEN_SECRET: "test-secret", TELEGRAM_BOT_TOKEN: "1:test", TELEGRAM_CHAT_ID_1: "500" });
delete process.env.TELEGRAM_WEBHOOK_URL;
delete process.env.RENDER_EXTERNAL_URL;
// Nothing here may reach Telegram.
global.fetch = () => { throw new Error("no network in this test"); };
const TelegramBot = require("node-telegram-bot-api");
TelegramBot.prototype._request = () => { throw new Error("no network in this test"); };
const sent = [];
TelegramBot.prototype.setMyCommands = async () => {};
TelegramBot.prototype.sendMessage = async (chatId, text, options) => { sent.push({ chatId, text, options }); };
const userModel = require("../model/user.model");
const orderModel = require("../model/order.model");
const statusModel = require("../model/status.model");
const productModel = require("../model/product.model");
const { reportMessage } = require("./report-message");
const { todoOf, totals } = require("../services/overview.rules");
const { init, handleUpdate } = require("./bot");

const query = (value) => {
  const steps = { select: () => steps, sort: () => steps, lean: async () => value };
  return steps;
};
const wrote = [];
for (const model of [orderModel, productModel, statusModel, userModel]) {
  for (const way of ["updateOne", "updateMany", "findOneAndUpdate", "findByIdAndUpdate", "bulkWrite", "create", "deleteOne"]) model[way] = () => { wrote.push(way); throw new Error("the report only reads"); };
}
let looked = 0;
orderModel.find = () => { looked += 1; return query([]); };
statusModel.find = () => query([]);
productModel.find = () => query([{ _id: "64b000000000000000000001", name: "Chai 200ml", stock: 0 }]);
const chats = { 1: { roles: [{ role: "ADMIN" }] }, 2: { roles: [{ role: "NORMAL_USER" }] } };
userModel.findOne = ({ telegramChatId }) => ({ populate: async () => chats[telegramChatId] || null });

init();
const say = async (chatId, text) => {
  sent.length = 0;
  await handleUpdate({ update_id: 1, message: { message_id: 1, chat: { id: chatId }, text } });
  for (let i = 0; i < 50 && !sent.length; i++) await new Promise((resolve) => { setTimeout(resolve, 5); });
  return sent[0];
};

test("only a chat linked to an admin gets the report", async () => {
  for (const chatId of [2, 3, 500]) { // a linked buyer, a stranger, and a chat that is not linked
    const { text } = await say(chatId, "/baocao");
    assert.match(text, /chưa liên kết/);
    assert.doesNotMatch(text, /đơn/);
  }
  assert.equal(looked, 0);
  for (const text of ["/baocao", "/baocao@jager_shop_bot"]) {
    const answer = await say(1, text);
    assert.equal(answer.chatId, 1);
    assert.match(answer.text, /^Báo cáo lúc \d\d:\d\d ngày \d\d\/\d\d/);
    assert.match(answer.text, /Hôm nay: chưa có đơn/);
    assert.match(answer.text, /Hết hàng: Chai 200ml/);
  }
  assert.deepEqual(wrote, []);
});

test("a failed report says so", async () => {
  const find = statusModel.find;
  statusModel.find = () => { throw new Error("down"); };
  const { text } = await say(1, "/baocao");
  statusModel.find = find;
  assert.match(text, /Chưa lấy được số liệu/);
});

test("the report names what is waiting, in few lines", () => {
  const vn = (text) => new Date(`${text}+07:00`);
  const now = vn("2027-01-02T14:05:00");
  const order = (id, createdAt, more) => ({ _id: `64b0000000000000000000${id}`, createdAt: vn(createdAt), statusName: "CREATED", total: "430.000", items: [], ...more });
  const orders = [
    order("a1", "2027-01-02T10:30:00", { shippingMethod: "GRAB_4H" }),
    order("a2", "2027-01-02T09:00:00", { shippingMethod: "GRAB_4H", statusName: "SHIPPING", history: [{ status: "SHIPPING", at: vn("2027-01-02T10:00:00") }] }),
    order("a3", "2026-12-31T09:00:00", { statusName: "CONFIRMED", shippingPending: true, history: [{ status: "CONFIRMED", at: vn("2026-12-31T14:05:00") }] }),
    order("a4", "2026-12-31T14:05:00", { statusName: "SHIPPING" }),
    order("a5", "2024-04-01T09:00:00"),
  ];
  const some = { ...totals(orders), before: totals([]) };
  const todo = { ...todoOf(orders, now), stock: Array.from({ length: 7 }, (_, i) => ({ name: `Chai ${i}`, stock: i })) };
  const text = reportMessage({ now, todo, periods: [{ key: "today", ...some }] });
  assert.match(text, /^Báo cáo lúc 14:05 ngày 02\/01\n/);
  assert.match(text, /Hôm nay: 5 đơn, 2\.150\.000đ\n {3}Hôm qua tới giờ này: chưa có đơn/);
  assert.match(text, /#0000A1: giao 4 tiếng, còn 25 phút; chờ gọi 3 giờ/);
  assert.match(text, /#0000A2: giao 4 tiếng, trễ 1 giờ/);
  assert.match(text, /#0000A3: chưa báo phí giao; Đã xác nhận đã 2 ngày/);
  assert.match(text, /#0000A4: Đang giao \(đặt 2 ngày trước\)/);
  assert.match(text, /… và 2 mục nữa/);
  assert.match(text, /1 đơn quá 30 ngày chưa đóng/);
  assert.match(text, /\/admin$/);
  assert.doesNotMatch(text, /Hẹn giao/);
  const booked = order("a6", "2027-01-01T09:00:00", { statusName: "CONFIRMED", deliveryDay: { day: "2027-01-03", part: "morning", from: 8, until: 12 } });
  assert.match(reportMessage({ now, todo: { ...todoOf([booked], now), stock: [] }, periods: [] }), /Hẹn giao:\n• #0000A6: ngày mai, Chủ Nhật 3\/1, buổi sáng \(8h đến 12h\), Đã xác nhận/);
});
