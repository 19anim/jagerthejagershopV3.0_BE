const test = require("node:test");
const assert = require("node:assert/strict");
process.env.ACCESS_TOKEN_SECRET = "test-secret";
delete process.env.TELEGRAM_BOT_TOKEN;
const userModel = require("../../model/user.model");
const roleModel = require("../../model/role.model");
const statusModel = require("../../model/status.model");
const productModel = require("../../model/product.model");
const orderModel = require("../../model/order.model");
const { signQuote } = require("../../services/delivery.service");
const { placeOrderAndSendMessage } = require("./orders.controller");
const { addUser } = require("./users.controller");

const res = () => ({
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; },
});
const productId = "64b000000000000000000001";
const userInfor = { receipentName: "An", phoneNumber: "0900000001", address: "12 Lê Lợi", ward: "Phường Bến Thành" };

const place = async (order) => {
  const saved = [];
  userModel.findOne = async () => null;
  statusModel.findOne = async () => ({ _id: "64b000000000000000000009" });
  productModel.find = async () => [{ _id: productId, name: "Chai 700ml", priceInInteger: 430000, category: null }];
  productModel.updateOne = async () => ({ modifiedCount: 1 });
  orderModel.prototype.save = async function save() { saved.push(this); return this; };
  const r = res();
  const items = [{ _id: productId, quantity: 2, name: "Chai 700ml", priceInInteger: 1 }];
  await placeOrderAndSendMessage({ body: { order: { userInfor, items, paymentMethod: "CASH", deliveryQuote: signQuote(32000, userInfor), ...order } } }, r);
  return { r, saved };
};

test("the total comes from database prices, not from the request", async () => {
  const { r, saved } = await place({ total: "892.000" });
  assert.equal(r.statusCode, 200);
  assert.equal(saved[0].total, "892.000");
  assert.equal(saved[0].shippingFee, 32000);
});

test("a far ward is ordered without the fee, and says so", async () => {
  const { r, saved } = await place({ total: "860.000", deliveryQuote: signQuote(null, userInfor) });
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
