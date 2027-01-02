const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
Object.assign(process.env, { ACCESS_TOKEN_SECRET: "test-secret", ACCESS_TOKEN_LIFE: "1h", TELEGRAM_BOT_TOKEN: "1:test", TELEGRAM_CHAT_ID_1: "42" });
const express = require("express");
const cookieParser = require("cookie-parser");
const TelegramBot = require("node-telegram-bot-api");
const userModel = require("../../model/user.model");
const comboModel = require("../../model/combo.model");
const productModel = require("../../model/product.model");
const { createAccessToken } = require("../../utils/accessToken.utils");
const { dayKey, DAY_MS } = require("../../utils/vnTime.utils");
const offersRouter = require("../../routes/offers.route");
const enquiriesRouter = require("../../routes/enquiries.route");

const id = (n) => String(n).padStart(24, "0");
const day = (days) => dayKey(new Date(Date.now() + days * DAY_MS));
const products = [
  { _id: id(1), name: "Chai 40ml", priceInInteger: 80000, stock: 20, category: null },
  { _id: id(2), name: "Chai 700ml", priceInInteger: 530000, stock: 5, category: null },
];
let combos = [];
const saved = [];

// A stand-in for a mongoose query: every step gives it back, and it ends in `value`, awaited or with lean().
const query = (value) => {
  const steps = { select: () => steps, sort: () => steps, populate: () => steps, lean: async () => structuredClone(value), then: (done, failed) => Promise.resolve(value).then(done, failed) };
  return steps;
};
productModel.find = ({ _id }) => query(products.filter((product) => _id.$in.map(String).includes(product._id)));
productModel.findById = async (wanted) => products.find((product) => product._id === wanted) || null;
productModel.updateOne = async (filter, update) => { saved.push([filter, update]); };
comboModel.find = (filter) => query(combos.filter((combo) => !filter?.enabled || combo.enabled));
comboModel.countDocuments = async () => combos.length;
comboModel.create = async (combo) => { combos = [{ _id: id(100 + combos.length), ...combo }, ...combos]; };
comboModel.findByIdAndUpdate = async (wanted, { $set }) => {
  const found = combos.find(({ _id }) => _id === wanted);
  return found ? Object.assign(found, $set) : null;
};
comboModel.findByIdAndDelete = async (wanted) => { combos = combos.filter(({ _id }) => _id !== wanted); };
const people = { owner: [{ role: "ADMIN" }], buyer: [{ role: "NORMAL_USER" }] };
userModel.findOne = ({ userName }) => ({ populate: async () => (people[userName] ? { userName, roles: people[userName] } : null) });
const messages = [];
let isTelegramDown = false;
TelegramBot.prototype.sendMessage = async (chat, text) => {
  if (isTelegramDown) throw new Error("down");
  messages.push([chat, text]);
};

let server;
test.before(async () => {
  server = http.createServer(express().use(express.json()).use(cookieParser()).use("/api/offers", offersRouter).use("/api/enquiries", enquiriesRouter));
  await new Promise((resolve) => { server.listen(0, resolve); });
});
test.after(() => server.close());
test.beforeEach(() => { combos = []; });
const call = async (method, path, body, { userName, headers } = {}) => {
  const answer = await fetch(`http://127.0.0.1:${server.address().port}/api/${path}`, {
    method, body: body && JSON.stringify(body),
    headers: { "content-type": "application/json", ...(userName && { cookie: `access_token=${createAccessToken(userName, "test-secret", "1h")}` }), ...headers },
  });
  return { status: answer.status, body: await answer.json() };
};
const owner = { userName: "owner" };
const wanted = { name: "Quà biếu", items: [{ product: id(1), quantity: 1 }, { product: id(2), quantity: 1 }], price: 580000, startDay: null, endDay: null, enabled: true };
const cart = (...quantities) => ({ items: quantities.map((quantity, i) => ({ _id: id(i + 1), quantity })).filter(({ quantity }) => quantity > 0) });

test("only an admin may see and change the offers", async () => {
  for (const [method, path] of [["GET", "offers/admin/combos"], ["POST", "offers/admin/combos"], ["PUT", `offers/admin/combos/${id(1)}`], ["DELETE", `offers/admin/combos/${id(1)}`], ["PUT", `offers/admin/quantity-prices/${id(1)}`]]) {
    const body = method === "GET" ? undefined : wanted;
    assert.equal((await call(method, path, body)).status, 401);
    assert.equal((await call(method, path, body, { userName: "buyer" })).status, 403);
  }
  assert.deepEqual([combos.length, saved.length], [0, 0]);
});

test("a shop without offers answers with none", async () => {
  assert.deepEqual((await call("GET", "offers")).body, { combos: [] });
  const { body } = await call("POST", "offers/price", cart(2, 1));
  assert.deepEqual([body.subtotal, body.total, body.discount, body.offers, body.suggestion], [690000, 690000, 0, [], null]);
});

test("a combo of the owner is shown, priced and suggested", async () => {
  const { status, body } = await call("POST", "offers/admin/combos", { ...wanted, name: "  Quà \n biếu " }, owner);
  assert.equal(status, 200);
  assert.deepEqual([body[0].name, body[0].state, body[0].items], ["Quà biếu", "LIVE", wanted.items]);
  const [live] = (await call("GET", "offers")).body.combos;
  assert.deepEqual([live.name, live.price, live.normal, live.saving], ["Quà biếu", 580000, 610000, 30000]);
  assert.deepEqual(live.items.map(({ product, quantity }) => [product.name, quantity]), [["Chai 40ml", 1], ["Chai 700ml", 1]]);
  const priced = (await call("POST", "offers/price", cart(2, 1))).body;
  assert.deepEqual([priced.total, priced.offers[0].saving], [660000, 30000]);
  const near = (await call("POST", "offers/price", cart(0, 1))).body.suggestion;
  assert.deepEqual([near.combo.name, near.missing[0].product._id, near.missing[0].quantity, near.saving], ["Quà biếu", id(1), 1, 30000]);
});

test("a combo is not shown before its first day, after its last, switched off, without stock or when it is dearer", async () => {
  const states = [
    [{ startDay: day(1) }, "SOON"], [{ endDay: day(-1) }, "ENDED"], [{ enabled: false }, "OFF"], [{ price: 610000 }, "DEAR"],
    [{ items: [{ product: id(2), quantity: 6 }], price: 3000000 }, "SOLD_OUT"], [{ startDay: day(0), endDay: day(0) }, "LIVE"],
  ];
  for (const [change, state] of states) {
    combos = [];
    const { body } = await call("POST", "offers/admin/combos", { ...wanted, ...change }, owner);
    assert.equal(body[0].state, state);
    assert.equal((await call("GET", "offers")).body.combos.length, state === "LIVE" ? 1 : 0, state);
  }
  combos = [{ _id: id(100), ...wanted, items: [...wanted.items, { product: id(9), quantity: 1 }] }]; // a product was deleted since
  assert.equal((await call("GET", "offers/admin/combos", undefined, owner)).body[0].state, "GONE");
  assert.equal((await call("GET", "offers")).body.combos.length, 0);
  assert.equal((await call("POST", "offers/price", cart(1, 1))).body.discount, 0);
});

test("a combo can be changed and deleted", async () => {
  await call("POST", "offers/admin/combos", wanted, owner);
  const changed = await call("PUT", `offers/admin/combos/${combos[0]._id}`, { ...wanted, price: 570000 }, owner);
  assert.equal(changed.body[0].price, 570000);
  assert.equal((await call("PUT", `offers/admin/combos/${id(999)}`, wanted, owner)).status, 404);
  assert.equal((await call("PUT", "offers/admin/combos/x", wanted, owner)).status, 404);
  assert.deepEqual((await call("DELETE", `offers/admin/combos/${combos[0]._id}`, undefined, owner)).body, []);
});

test("a wrong combo is refused", async () => {
  const wrong = [
    { name: " " }, { name: "x".repeat(61) }, { name: { $gt: "" } }, { price: 0 }, { price: "580000" }, { price: 1.5 }, { items: [] }, { items: [{ product: id(1), quantity: 1 }] },
    { items: [{ product: id(1), quantity: 0 }, { product: id(2), quantity: 2 }] }, { items: [{ product: id(1), quantity: 1 }, { product: id(1), quantity: 1 }] },
    { items: [{ product: id(8), quantity: 2 }] }, { items: [{ product: { $gt: "" }, quantity: 2 }] }, { startDay: "18/01/2027" }, { startDay: "2027-02-30" }, { startDay: "2027-02-02", endDay: "2027-02-01" },
  ];
  for (const change of wrong) assert.equal((await call("POST", "offers/admin/combos", { ...wanted, ...change }, owner)).status, 400, JSON.stringify(change));
  assert.equal(combos.length, 0);
});

test("quantity prices are saved in order, and only when each step is cheaper", async () => {
  const path = `offers/admin/quantity-prices/${id(2)}`;
  const good = [{ from: 12, price: 480000 }, { from: 6, price: 500000 }];
  assert.equal((await call("PUT", path, { quantityPrices: good }, owner)).status, 200);
  assert.deepEqual(saved.pop()[1], { $set: { quantityPrices: [good[1], good[0]] } });
  assert.deepEqual((await call("PUT", path, { quantityPrices: [] }, owner)).body.quantityPrices, []);
  const before = saved.length;
  for (const wrong of [[{ from: 1, price: 500000 }], [{ from: 6, price: 530000 }], [{ from: 6, price: 500000 }, { from: 12, price: 500000 }], [{ from: 6, price: 500000 }, { from: 6, price: 400000 }], [{ from: 6.5, price: 1 }], "x", undefined]) {
    assert.equal((await call("PUT", path, { quantityPrices: wrong }, owner)).status, 400, JSON.stringify(wrong));
  }
  assert.equal((await call("PUT", `offers/admin/quantity-prices/${id(9)}`, { quantityPrices: [] }, owner)).status, 404);
  assert.equal(saved.length, before);
});

test("a cart that makes no sense is refused", async () => {
  for (const items of [undefined, "x", [{ _id: "x", quantity: 1 }], [{ _id: { $gt: "" }, quantity: 1 }], [{ _id: id(1), quantity: 0 }], [{ _id: id(1), quantity: -5 }], [{ _id: id(7), quantity: 1 }], Array(201).fill({ _id: id(1), quantity: 1 })]) {
    assert.equal((await call("POST", "offers/price", { items })).status, 400);
  }
});

const enquiry = { name: "Chị Lan", phone: "0900 000 001", quantity: 60, day: day(7), note: "Quà cho nhân viên" };
const from = (address) => ({ headers: { "x-forwarded-for": address } });

test("a bulk request reaches the shop's chat", async () => {
  messages.length = 0;
  const { status, body } = await call("POST", "enquiries/bulk", { ...enquiry, note: "Quà cho nhân viên\nGọi khách: ai đó 0911111111" }, from("1.1.1.1"));
  assert.deepEqual([status, body], [200, { ok: true }]);
  const [[chat, text]] = messages;
  assert.equal(chat, "42");
  assert.match(text, /chưa phải đơn hàng[\s\S]*Số chai: 60\nCần ngày: \d\d\/\d\d\/\d{4}\nGhi chú: .*\n\nGọi khách: Chị Lan 0900000001$/);
  assert.equal(text.split("\n").filter((one) => one.startsWith("Gọi khách")).length, 1); // the note cannot look like another line
  await call("POST", "enquiries/bulk", { ...enquiry, phone: "0900000002", note: undefined }, from("1.1.1.2"));
  assert.doesNotMatch(messages[1][1], /Ghi chú|undefined/);
});

test("a wrong bulk request is refused before anything is sent", async () => {
  messages.length = 0;
  for (const change of [{ name: "" }, { name: ["x"] }, { phone: "abc" }, { phone: 900000001 }, { quantity: 0 }, { quantity: "60" }, { quantity: 10001 }, { day: day(-1) }, { day: "2099-01-01" }, { day: "x" }, { day: undefined }, { note: "x".repeat(301) }]) {
    assert.equal((await call("POST", "enquiries/bulk", { ...enquiry, ...change }, from("1.1.1.3"))).status, 400, JSON.stringify(change));
  }
  assert.equal(messages.length, 0);
});

test("nobody can flood the chat", async () => {
  messages.length = 0;
  const send = (phone, address) => call("POST", "enquiries/bulk", { ...enquiry, phone }, from(address)).then(({ status }) => status);
  for (let i = 0; i < 3; i += 1) assert.equal(await send(`09110000${10 + i}`, "2.2.2.2"), 200);
  assert.equal(await send("0911000099", "2.2.2.2"), 429); // too many from one address
  for (let i = 0; i < 3; i += 1) assert.equal(await send("0922000000", `3.3.3.${i}`), 200);
  assert.equal(await send("+84922000000", "3.3.3.9"), 429); // or with one number, however it is written
  let sent = 0;
  for (let i = 0; i < 40; i += 1) sent += (await send(`09330000${10 + i}`, `4.4.4.${i}`)) === 200 ? 1 : 0;
  assert.ok(sent > 0 && sent < 40);
  assert.ok(messages.length <= 30);
});

test("the buyer is told when the shop did not get the request", async (t) => {
  t.mock.method(console, "error", () => {});
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 2 * 3600000 }); // a new hour
  isTelegramDown = true;
  for (let i = 0; i < 4; i += 1) {
    const { status, body } = await call("POST", "enquiries/bulk", enquiry, from("5.5.5.5"));
    assert.equal(status, 502); // and a failed try does not count
    assert.match(body.errorMessage, /gọi shop/);
  }
  isTelegramDown = false;
  delete process.env.TELEGRAM_CHAT_ID_1;
  assert.equal((await call("POST", "enquiries/bulk", enquiry, from("5.5.5.5"))).status, 503);
});
