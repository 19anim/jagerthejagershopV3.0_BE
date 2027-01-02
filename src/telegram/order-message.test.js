const test = require("node:test");
const assert = require("node:assert/strict");
process.env.ACCESS_TOKEN_SECRET = "test-secret";
const { NEXT, STATUS_TEXT, orderMessage, orderButtons, cancelButtons, readPress, withStatus } = require("./order-message");
const { ORDER_STATUSES, maskPhone, newTrackingKey, trackOrder } = require("../services/orderStatus.service");

const order = {
  _id: "64b000000000000000abc123", userName: "Guess", isGuess: true, total: "882.000", paymentMethod: "TO_ARRANGE", source: "WEB", trackingKey: "abcdefghij_-1234",
  receipentName: "An", phoneNumber: "0900000001", address: "12 Lê Lợi", ward: "Phường Bến Thành", city: "TP. Hồ Chí Minh", shippingFee: 22000, shippingMethod: "GRAB_4H",
};
const lines = [{ quantity: 2, name: "Chai 700ml" }];
const texts = (keyboard) => keyboard.inline_keyboard.flat().map(({ text }) => text);

test("the message has all the shop needs to call, send and pass on the link", () => {
  const message = orderMessage(order, lines, new Date("2027-01-18T10:30:00+07:00"));
  for (const part of [
    "Đơn mới #ABC123 (khách vãng lai)", "2 x Chai 700ml", "Tổng: 882.000 VNĐ", "phí giao: 22.000 VNĐ", "CHƯA THANH TOÁN", "Gọi khách: An 0900000001",
    "12 Lê Lợi, Phường Bến Thành, TP. Hồ Chí Minh", "Grab 4 tiếng, giao trước 14:30", "/vi/order/abcdefghij_-1234",
  ]) assert.ok(message.includes(part), part);
  assert.doesNotMatch(message, /undefined|null|false/);
  assert.match(orderMessage({ ...order, shippingPending: true, shippingFee: 0, shippingMethod: "GHN", shippingGrams: 1390 }, lines), /CHƯA TÍNH[\s\S]*GHN, khoảng 1,4 kg/);
  const fromBot = orderMessage({ ...order, source: "TELEGRAM", paymentMethod: "CASH", shippingMethod: null, discountType: "PERCENT", discountValue: 10 }, lines);
  assert.match(fromBot, /tạo từ Telegram[\s\S]*Giảm giá: 10%[\s\S]*Thanh toán: tiền mặt/);
  assert.doesNotMatch(fromBot, /Gọi khách|undefined/);
});

test("the colour stands behind the name, and a missing one cannot be overlooked", () => {
  const message = orderMessage(order, [{ quantity: 2, name: "Đầu hươu", color: "đen" }, { quantity: 1, name: "Đầu hươu", color: null, needsColor: true }, ...lines]);
  assert.match(message, /2 x Đầu hươu, màu đen\n1 x Đầu hươu, CHƯA CHỌN MÀU\n2 x Chai 700ml\n/);
});

test("a chosen day stands right under the title", () => {
  const booked = orderMessage({ ...order, shippingMethod: "GRAB", deliveryDay: { day: "2027-02-04", part: "morning", from: 8, until: 12 } }, lines);
  assert.match(booked, /^Đơn mới #ABC123 .*\nHẸN GIAO: Thứ Năm 4\/2, buổi sáng \(8h đến 12h\)\n2 x Chai/);
  assert.match(booked, /Cách giao: Grab, gọi xe theo giờ hẹn/);
  assert.doesNotMatch(orderMessage(order, lines), /HẸN GIAO|hẹn ở trên/);
});

test("a gift says who it is for, who gives it and the wish", () => {
  const gift = { key: "secretcardkey_12", to: "Dì Bảy", from: "Tuấn", wish: "Cầu vừa đủ xài\n\nTrạng thái: Đã hủy", design: "mai" };
  const message = orderMessage({ ...order, gift }, lines);
  for (const part of ["QUÀ TẶNG", "Thiệp gửi: Dì Bảy", "Người tặng: Tuấn", "Lời chúc: Cầu vừa đủ xài", "Gọi khách: An 0900000001"]) assert.ok(message.includes(part), part);
  assert.doesNotMatch(message, /secretcardkey|undefined/);
  assert.match(withStatus(message, {}, "CONFIRMED"), /Link theo dõi[\s\S]*Trạng thái: Đã xác nhận/); // the wish cannot pass for the status
  const surprise = orderMessage({ ...order, gift: { ...gift, phone: "0911111111" } }, lines);
  assert.match(surprise, /Gọi người tặng: Tuấn 0911111111\nNgười nhận hàng .*: An 0900000001/);
  assert.doesNotMatch(surprise, /Gọi khách/);
  assert.doesNotMatch(orderMessage(order, lines), /QUÀ|Thiệp|Lời chúc/);
});

test("every status has a name and only leads forward", () => {
  for (const status of ORDER_STATUSES) {
    assert.ok(STATUS_TEXT[status]);
    for (const next of NEXT[status]) assert.ok(ORDER_STATUSES.indexOf(next) > ORDER_STATUSES.indexOf(status));
  }
});

test("the buttons follow the order", () => {
  assert.deepEqual(texts(orderButtons(order, "CREATED")), ["Đã xác nhận", "Hủy đơn"]);
  assert.deepEqual(texts(orderButtons(order, "CONFIRMED")), ["Đã nhận tiền", "Đang giao", "Hủy đơn"]);
  assert.deepEqual(texts(orderButtons({ ...order, shippingMethod: "GHN" }, "SHIPPING")), ["Hoàn tất", "Nhập mã vận đơn GHN", "Hủy đơn"]);
  for (const status of ["COMPLETED", "CANCELLED"]) assert.deepEqual(texts(orderButtons({ ...order, shippingMethod: "GHN" }, status)), []);
});

test("only presses signed by the shop count", () => {
  const all = [...orderButtons({ ...order, shippingMethod: "GHN" }, "PAID").inline_keyboard, ...cancelButtons(order).inline_keyboard].flat();
  for (const { callback_data } of all) {
    assert.ok(Buffer.byteLength(callback_data) <= 64); // Telegram's limit
    assert.equal(readPress(callback_data).orderId, order._id);
  }
  const [{ callback_data: good }] = all;
  const forged = [good.replace(/.$/, (last) => (last === "0" ? "1" : "0")), good.replace("abc123", "abc124"), good.replace(/:[^:]*$/, ""), "os:", "cat:1", undefined];
  for (const data of forged) assert.equal(readPress(data), null);
});

test("the status under the message is replaced, not repeated", () => {
  const now = new Date("2027-01-18T10:30:00+07:00");
  const once = withStatus("Đơn mới #ABC123", {}, "CONFIRMED", now);
  assert.equal(once, "Đơn mới #ABC123\n\nTrạng thái: Đã xác nhận (10:30)");
  assert.equal(withStatus(once, { carrierCode: "GHN123" }, "SHIPPING", now), "Đơn mới #ABC123\n\nTrạng thái: Đang giao (10:30)\nMã vận đơn: GHN123");
});

test("the private link cannot be guessed and hides the phone number", async () => {
  const keys = Array.from({ length: 50 }, newTrackingKey);
  assert.equal(new Set(keys).size, 50);
  assert.ok(keys.every((key) => /^[\w-]{16}$/.test(key)));
  assert.deepEqual([900000001, "0900000001", 84900000001, 1, undefined].map(maskPhone), ["090****001", "090****001", "090****001", "", ""]);
  for (const key of ["", "short", undefined, { $ne: null }, "64b000000000000000abc123"]) await assert.rejects(trackOrder(key), { statusCode: 404 });
});

test("combos and quantity prices stand under the bottles, and an order without them looks as before", () => {
  const offers = [{ kind: "COMBO", name: "Quà biếu", count: 2, saving: 60000 }, { kind: "COMBO", name: "Combo Mini", count: 1, saving: 5000 }, { kind: "QUANTITY", name: "Chai 700ml", count: 6, from: 6, saving: 180000 }];
  const message = orderMessage({ ...order, offers }, lines);
  assert.ok(message.includes("2 x Chai 700ml\nCombo Quà biếu x2: -60.000 VNĐ\nCombo Mini: -5.000 VNĐ\nGiá từ 6 chai, Chai 700ml: -180.000 VNĐ\n\nTổng: 882.000 VNĐ"));
  assert.equal(orderMessage({ ...order, offers: [] }, lines), orderMessage(order, lines));
});
