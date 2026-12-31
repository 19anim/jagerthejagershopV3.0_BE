const test = require("node:test");
const assert = require("node:assert/strict");
process.env.ACCESS_TOKEN_SECRET = "test-secret";
delete process.env.TELEGRAM_BOT_TOKEN;
const userModel = require("../../model/user.model");
const roleModel = require("../../model/role.model");
const statusModel = require("../../model/status.model");
const productModel = require("../../model/product.model");
const { ShopSetting } = require("../../model/shopSetting.model");
const orderModel = require("../../model/order.model");
const { signQuote } = require("../../services/delivery.service");
const { placeOrderAndSendMessage, buildOrderMessage } = require("./orders.controller");
const { addUser } = require("./users.controller");

const res = () => ({
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; },
});
const productId = "64b000000000000000000001";
const userInfor = { receipentName: "An", phoneNumber: "0900000001", address: "12 Lê Lợi", ward: "Phường Bến Thành" };

const grab = (fee) => signQuote({ by: "GRAB", fee, grams: null }, userInfor);

const place = async (order) => {
  const saved = [];
  userModel.findOne = async () => null;
  statusModel.findOne = async () => ({ _id: "64b000000000000000000009" });
  productModel.find = async () => [{ _id: productId, name: "Chai 700ml", priceInInteger: 430000, category: null }];
  productModel.updateOne = async () => ({ modifiedCount: 1 });
  orderModel.prototype.save = async function save() { saved.push(this); return this; };
  const r = res();
  const items = [{ _id: productId, quantity: 2, name: "Chai 700ml", priceInInteger: 1 }];
  await placeOrderAndSendMessage({ body: { order: { userInfor, items, paymentMethod: "CASH", deliveryQuote: grab(32000), ...order } } }, r);
  return { r, saved };
};

test("the total comes from database prices, not from the request", async () => {
  const { r, saved } = await place({ total: "892.000" });
  assert.equal(r.statusCode, 200);
  assert.equal(saved[0].total, "892.000");
  assert.equal(saved[0].shippingFee, 32000);
});

test("an order to another province goes by GHN, for the goods the fee was made for", async () => {
  const hanoi = { ...userInfor, city: "Hà Nội", ward: "Cầu Giấy" };
  const quote = (quantity) => signQuote({ by: "GHN", fee: 65000, grams: 2780 }, hanoi, [{ _id: productId, quantity }]);
  const { r, saved } = await place({ total: "925.000", userInfor: hanoi, deliveryQuote: quote(2) });
  assert.equal(r.statusCode, 200);
  assert.equal(saved[0].shippingMethod, "GHN");
  assert.equal(saved[0].shippingGrams, 2780);
  assert.equal(saved[0].city, "Hà Nội");
  assert.equal((await place({ total: "925.000", userInfor: hanoi, deliveryQuote: quote(1) })).r.statusCode, 409);
  assert.equal((await place({ total: "925.000", userInfor: { ...hanoi, ward: "" }, deliveryQuote: quote(2) })).r.statusCode, 400);
});

test("a 4-hour order is refused outside its hours, even with a quote from before", async () => {
  const order = { total: "882.000", deliveryQuote: signQuote({ by: "GRAB_4H", fee: 22000, grams: null }, userInfor) };
  const hours = (from, until) => { ShopSetting.findOne = () => ({ lean: async () => ({ delivery: { slow: { from, until } } }) }); };
  hours(0, 24);
  const { r, saved } = await place(order);
  assert.equal(r.statusCode, 200);
  assert.equal(saved[0].shippingMethod, "GRAB_4H");
  hours(0, 0);
  const late = await place(order);
  assert.equal(late.r.statusCode, 409);
  assert.equal(late.saved.length, 0);
});

test("without a payment method the order says that it is not paid", async () => {
  const { saved } = await place({ total: "892.000", paymentMethod: undefined });
  assert.equal(saved[0].paymentMethod, "TO_ARRANGE");
});

test("the Telegram message has all the shop needs to call and send", () => {
  const order = { userName: "Guess", lines: [{ quantity: 2, name: "Chai 700ml" }], total: "882.000", paymentMethod: "TO_ARRANGE", ...userInfor, city: "TP. Hồ Chí Minh", shippingFee: 22000, source: "WEB" };
  const message = buildOrderMessage({ ...order, shippingMethod: "GRAB_4H" });
  for (const part of ["2 Chai 700ml", "882.000 VNĐ", "NOT PAID", "An 0900000001", "12 Lê Lợi - Phường Bến Thành - TP. Hồ Chí Minh"]) assert.ok(message.includes(part), part);
  assert.match(message, /Send with Grab 4H: deliver before \d\d:\d\d\n/);
  assert.match(buildOrderMessage({ ...order, shippingMethod: "GRAB" }), /Send with Grab now/);
  assert.doesNotMatch(buildOrderMessage({ ...order, source: "TELEGRAM", paymentMethod: "CASH" }), /Call the buyer|NOT PAID/);
});

test("a far ward is ordered without the fee, and says so", async () => {
  const { r, saved } = await place({ total: "860.000", deliveryQuote: grab(null) });
  assert.equal(r.statusCode, 200);
  assert.equal(saved[0].shippingFee, 0);
  assert.equal(saved[0].shippingPending, true);
});

test("an order without a name, a phone number or an address is refused", async () => {
  for (const wrong of [{ receipentName: "" }, { phoneNumber: "abc" }, { phoneNumber: "" }, { address: "" }]) {
    const { r, saved } = await place({ total: "892.000", userInfor: { ...userInfor, ...wrong } });
    assert.equal(r.statusCode, 400);
    assert.equal(saved.length, 0);
  }
});

test("an order with another total is refused", async () => {
  for (const total of ["1", 1, "32.002", ""]) {
    const { r, saved } = await place({ total });
    assert.equal(r.statusCode, 409);
    assert.equal(saved.length, 0);
  }
});

test("signing up cannot ask for the admin role", async () => {
  const asked = [];
  userModel.findOne = async () => null;
  roleModel.findOne = async (query) => { asked.push(query.role); return { _id: productId, updateOne: async () => {} }; };
  userModel.prototype.save = async function save() { return this; };
  const r = res();
  await addUser({ body: { userName: "a", email: "a@example.com", password: "x", role: "ADMIN" } }, r);
  assert.equal(r.statusCode, 200);
  assert.deepEqual(asked, ["NORMAL_USER"]);
});
