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
const { DEFAULT_SCHEDULE, scheduleOf } = require("../../services/schedule.service");
const { placeOrderAndSendMessage } = require("./orders.controller");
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
  // Kept with the order, so that buying it again can tell what changed.
  assert.deepEqual(saved[0].toObject().items.map(({ quantity, price }) => [quantity, price]), [[2, 430000]]);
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

test("a chosen day is saved with the order, and one that is not possible any more stops it before the stock", async () => {
  const { days: [, tomorrow] } = scheduleOf({ ...DEFAULT_SCHEDULE, enabled: true });
  const deliveryDay = { day: tomorrow.day, part: "morning", from: 8, until: 12 };
  const store = (schedule) => { ShopSetting.findOne = () => ({ lean: async () => ({ schedule }) }); };
  store({ enabled: true });
  const { r, saved } = await place({ total: "892.000", deliveryDay });
  assert.equal(r.statusCode, 200);
  assert.deepEqual(saved[0].toObject().deliveryDay, deliveryDay);
  store({ enabled: true, closed: [{ from: tomorrow.day, to: tomorrow.day }] });
  const closed = await place({ total: "892.000", deliveryDay });
  assert.equal(closed.r.statusCode, 409);
  assert.match(closed.r.body.errorMessage, /Shop nghỉ/);
  assert.equal(closed.saved.length, 0);
  // As soon as possible still works, also from a page that does not know of days.
  const plain = await place({ total: "892.000" });
  assert.equal(plain.r.statusCode, 200);
  assert.ok(!("deliveryDay" in plain.saved[0].toObject()));
});

test("a gift is saved with its card, and an order without one has none", async () => {
  const gift = { to: "Dì Bảy", from: "Tuấn", wish: "Cầu vừa đủ xài", design: "song" };
  const { r, saved } = await place({ total: "892.000", gift });
  assert.equal(r.statusCode, 200);
  const { key, ...rest } = saved[0].toObject().gift;
  assert.deepEqual(rest, gift);
  assert.match(key, /^[\w-]{16}$/);
  assert.notEqual(key, saved[0].trackingKey);
  assert.equal(saved[0].total, "892.000"); // the card is free
  const plain = await place({ total: "892.000" });
  assert.ok(!("gift" in plain.saved[0].toObject()));
});

test("a card that is not complete stops the order before anything is taken from stock", async () => {
  const { r, saved } = await place({ total: "892.000", gift: { to: "Dì Bảy", from: "", wish: "x", design: "mai" } });
  assert.equal(r.statusCode, 400);
  assert.match(r.body.errorMessage, /Thiệp cần có/);
  assert.equal(saved.length, 0);
});

test("without a payment method the order says that it is not paid", async () => {
  const { saved } = await place({ total: "892.000", paymentMethod: undefined });
  assert.equal(saved[0].paymentMethod, "TO_ARRANGE");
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
