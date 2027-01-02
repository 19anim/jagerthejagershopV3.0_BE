const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
process.env.ACCESS_TOKEN_SECRET = "test-secret";
process.env.ACCESS_TOKEN_LIFE = "1h";
delete process.env.TELEGRAM_BOT_TOKEN;
const express = require("express");
const cookieParser = require("cookie-parser");
const userModel = require("../../model/user.model");
const orderModel = require("../../model/order.model");
const reviewModel = require("../../model/review.model");
const { createAccessToken } = require("../../utils/accessToken.utils");
const { saveReview, orderByKey, withRatings, EDIT_DAYS, MAX_VERSIONS, MAX_PER_HOUR } = require("../../services/review.service");
const { reviewMessage, reviewButtons, handleReviewPress } = require("../../telegram/review-message");
const reviewsRouter = require("../../routes/reviews.route");

const DAY = 86400000;
const BOTTLE = { _id: "64b000000000000000000001", name: "Chai 700ml", vol: "700ml", image: "x" };
const GLASS = { _id: "64b000000000000000000002", name: "Ly 40ml", vol: "40ml", image: "x" };
const STRANGE = "64b000000000000000000003";
const orders = [
  { _id: "64b0000000000000000000a1", trackingKey: "delivered_key-01", userName: "buyer", status: "COMPLETED", items: [BOTTLE, GLASS, null] },
  { _id: "64b0000000000000000000a2", trackingKey: "on_its_way_key-2", userName: "buyer", status: "SHIPPING", items: [BOTTLE] },
  { _id: "64b0000000000000000000a3", trackingKey: "other_person_k-3", userName: "other", status: "COMPLETED", items: [BOTTLE] },
  { _id: "64b0000000000000000000a4", trackingKey: "typed_by_shop--4", userName: "owner", status: "COMPLETED", items: [BOTTLE] },
  { _id: "64b0000000000000000000a5", trackingKey: "busy_order_key-5", userName: "other", status: "COMPLETED", items: [BOTTLE] },
  { _id: "64b0000000000000000000a6", trackingKey: "changed_mind_k-6", userName: "other", status: "COMPLETED", items: [BOTTLE] },
  { _id: "64b0000000000000000000a7", trackingKey: "cancelled_key--7", userName: "other", status: "CANCELLED", items: [BOTTLE] },
];
const [DELIVERED, SENT, OTHER, TYPED, BUSY, CHANGED, CANCELLED] = orders;

// Stand-ins for the collections: queries give back themselves and end in `value`.
const query = (value) => {
  const steps = { value, lean: async () => value };
  for (const name of ["select", "populate"]) steps[name] = () => steps;
  steps.sort = () => steps;
  steps.skip = (n) => query(value.slice(n));
  steps.limit = (n) => query(value.slice(0, n));
  return steps;
};
orderModel.findOne = (filter) => {
  const found = orders.find((order) => Object.entries(filter).every(([name, value]) => order[name] === value));
  return query(found ? { ...found, status: [{ statusName: found.status }], items: found.items.map((item) => ({ item, quantity: 2 })) } : null);
};
const people = { owner: "ADMIN", buyer: "NORMAL_USER" };
userModel.findOne = ({ userName }) => ({ populate: async () => (people[userName] ? { userName, roles: [{ role: people[userName] }] } : null) });

let rows = [];
const matches = (filter) => (row) => Object.entries(filter).every(([name, value]) => String(row[name]) === String(value));
const plain = (row) => (row ? { ...row } : null);
reviewModel.findOne = (filter) => query(plain(rows.find(matches(filter))));
reviewModel.find = (filter) => {
  const found = rows.filter(matches(filter)).map(plain);
  return { ...query(found), sort: ({ writtenAt }) => query(found.sort((a, b) => writtenAt * (a.writtenAt - b.writtenAt))) };
};
reviewModel.countDocuments = async (filter) => rows.filter(matches(filter)).length;
reviewModel.exists = async (filter) => rows.some(matches(filter));
reviewModel.create = async (fields) => {
  if (rows.some(matches({ order: fields.order, product: fields.product }))) throw Object.assign(new Error("E11000"), { code: 11000 });
  const row = { _id: `64c0000000000000000000${String(rows.length + 10)}`, status: "PENDING", hideReason: null, reply: "", version: 1, createdAt: fields.writtenAt, ...fields };
  rows.push(row);
  return { toObject: () => plain(row) };
};
reviewModel.findOneAndUpdate = (filter, { $set, $inc }) => {
  const row = rows.find(matches(filter));
  if (row) Object.assign(row, $set, $inc && { version: row.version + $inc.version });
  return query(plain(row));
};
reviewModel.aggregate = async ([{ $match }]) => {
  const ids = $match.product.$in.map(String);
  const groups = new Map();
  for (const { product, stars } of rows.filter(({ status, product }) => status === $match.status && ids.includes(String(product)))) groups.set(String(product), [...(groups.get(String(product)) || []), stars]);
  return [...groups].map(([_id, all]) => ({ _id, count: all.length, average: all.reduce((sum, one) => sum + one, 0) / all.length }));
};

let server;
test.before(async () => {
  server = http.createServer(express().use(express.json()).use(cookieParser()).use("/api/reviews", reviewsRouter));
  await new Promise((resolve) => { server.listen(0, resolve); });
});
test.after(() => server.close());
test.beforeEach(() => { rows = []; });
const call = async (method, path, { as, body } = {}) => {
  const headers = { "content-type": "application/json", ...(as && { cookie: `access_token=${createAccessToken(as, "test-secret", "1h")}` }) };
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/reviews${path}`, { method, headers, body: body && JSON.stringify(body) });
  return { status: response.status, ...(await response.json()) };
};
const good = { stars: 5, name: "Tuấn Anh", text: "Giao nhanh, chai đẹp." };
const byLink = (order, product, body = good) => call("PUT", `/order/${order.trackingKey}/${product}`, { body });
const approve = (row, body) => call("PUT", `/admin/${row._id}`, { as: "owner", body: { status: "APPROVED", version: row.version, ...body } });

test("the private link of a delivered order offers each of its products once", async () => {
  const before = await call("GET", `/order/${DELIVERED.trackingKey}`);
  assert.equal(before.isDelivered, true);
  assert.deepEqual(before.items.map(({ product, review }) => [product.name, review]), [["Chai 700ml", null], ["Ly 40ml", null]]);
  const saved = await byLink(DELIVERED, BOTTLE._id);
  assert.deepEqual([saved.status, saved.stars, saved.name, saved.canChange], ["PENDING", 5, "Tuấn Anh", true]);
  const after = await call("GET", `/order/${DELIVERED.trackingKey}`);
  assert.equal(after.items[0].review.text, good.text);
  assert.equal(after.items[1].review, null);
});

test("an order that is not delivered, or was cancelled, cannot be reviewed", async () => {
  for (const order of [SENT, CANCELLED]) {
    assert.deepEqual(await call("GET", `/order/${order.trackingKey}`), { status: 200, isDelivered: false, items: [] });
    assert.equal((await byLink(order, BOTTLE._id)).status, 409);
  }
  assert.equal(rows.length, 0);
});

test("a product that was not in the order, or an unknown order, is refused", async () => {
  assert.equal((await byLink(DELIVERED, STRANGE)).status, 404);
  assert.equal((await byLink(OTHER, GLASS._id)).status, 404);
  assert.equal((await byLink({ trackingKey: "no_such_order--0" }, BOTTLE._id)).status, 404);
  assert.equal((await byLink({ trackingKey: "short" }, BOTTLE._id)).status, 404);
  assert.equal(rows.length, 0);
});

test("a second review changes the first, and has to be read by the shop again", async () => {
  await byLink(DELIVERED, BOTTLE._id);
  await approve(rows[0]);
  assert.equal((await call("GET", `/product/${BOTTLE._id}`)).reviews.length, 1);
  const again = await byLink(DELIVERED, BOTTLE._id, { ...good, stars: 2, text: "Uống rồi thấy ngọt quá." });
  assert.equal(again.status, "PENDING");
  assert.deepEqual([rows.length, rows[0].stars, rows[0].version], [1, 2, 2]);
  const shown = await call("GET", `/product/${BOTTLE._id}`);
  assert.deepEqual([shown.reviews.length, shown.rating], [0, null]);
  // The same words again are no change: a public review stays public.
  await approve(rows[0]);
  assert.equal((await byLink(DELIVERED, BOTTLE._id, { ...good, stars: 2, text: "Uống rồi thấy ngọt quá." })).status, "APPROVED");
  assert.equal(rows[0].version, 2);
});

test("two first reviews at the same moment are one", async () => {
  const order = await orderByKey(OTHER.trackingKey);
  const { findOne } = reviewModel;
  reviewModel.findOne = () => query(null); // both looked before either was saved
  const done = await Promise.allSettled([saveReview(order, BOTTLE._id, good), saveReview(order, BOTTLE._id, good)]);
  reviewModel.findOne = findOne;
  assert.deepEqual(done.map(({ status }) => status).sort(), ["fulfilled", "rejected"]);
  assert.equal(done.find(({ reason }) => reason).reason.statusCode, 409);
  assert.equal(rows.length, 1);
});

test("a review can be changed for a while, and not without end", async () => {
  const order = await orderByKey(CHANGED.trackingKey);
  const start = new Date("2027-01-02T03:00:00Z");
  const at = (days) => new Date(start.getTime() + days * DAY);
  await saveReview(order, BOTTLE._id, good, start);
  await saveReview(order, BOTTLE._id, { ...good, stars: 4 }, at(EDIT_DAYS - 1));
  await assert.rejects(saveReview(order, BOTTLE._id, { ...good, stars: 3 }, at(EDIT_DAYS + 1)), { statusCode: 409 });
  for (let n = 2; n < MAX_VERSIONS; n += 1) await saveReview(order, BOTTLE._id, { ...good, text: `Lần ${n}` }, at(1));
  await assert.rejects(saveReview(order, BOTTLE._id, { ...good, text: "Lần nữa" }, at(1)), { statusCode: 409 });
});

test("one order cannot send without end", async () => {
  const order = await orderByKey(BUSY.trackingKey);
  const now = new Date("2027-01-02T03:00:00Z");
  for (let n = 0; n < MAX_PER_HOUR; n += 1) await saveReview(order, BOTTLE._id, good, now);
  await assert.rejects(saveReview(order, BOTTLE._id, good, now), { statusCode: 429 });
  await saveReview(order, BOTTLE._id, good, new Date(now.getTime() + 2 * 3600000));
});

test("only a whole number of stars, a nickname and plain text without contacts", async () => {
  const refused = [
    { stars: 0 }, { stars: 6 }, { stars: 4.5 }, { stars: "5" }, { stars: { $gt: 0 } }, { stars: undefined },
    { name: "" }, { name: "   " }, { name: "12" }, { name: { a: 1 } }, { name: "a".repeat(31) }, { name: "<b>An</b>" }, { name: "An 0900000001" },
    { text: "a".repeat(601) }, { text: "Gọi 0900 000 001 nhé" }, { text: "xem https://x.vn" }, { text: "www.x.vn" }, { text: "viết cho a@b.vn" },
  ];
  for (const some of refused) assert.equal((await byLink(DELIVERED, BOTTLE._id, { ...good, ...some })).status, 400, JSON.stringify(some));
  assert.equal(rows.length, 0);
});

test("text is kept as text, and may be left out", async () => {
  assert.equal((await byLink(DELIVERED, BOTTLE._id, { ...good, text: "  Chai <b>700ml</b>\u202e giá 430.000\r\n\r\nngon " })).text, "Chai <b>700ml</b> giá 430.000\nngon");
  assert.equal((await byLink(DELIVERED, GLASS._id, { stars: 3, name: "An" })).text, "");
});

test("an account reviews its own orders only, and the shop's own account none", async () => {
  const path = (order) => `/mine/${order._id}`;
  assert.equal((await call("GET", path(DELIVERED))).status, 401);
  assert.equal((await call("GET", path(DELIVERED), { as: "buyer" })).items.length, 2);
  assert.equal((await call("GET", path(OTHER), { as: "buyer" })).status, 404);
  assert.equal((await call("GET", "/mine/nothing", { as: "buyer" })).status, 404);
  assert.equal((await call("PUT", `${path(OTHER)}/${BOTTLE._id}`, { as: "buyer", body: good })).status, 404);
  assert.equal((await call("PUT", `${path(TYPED)}/${BOTTLE._id}`, { as: "owner", body: good })).status, 403);
  assert.equal(rows.length, 0);
  assert.equal((await call("PUT", `${path(DELIVERED)}/${BOTTLE._id}`, { as: "buyer", body: good })).status, "PENDING");
});

test("only approved reviews are public, without a trace of the order", async () => {
  await byLink(DELIVERED, BOTTLE._id);
  await byLink(OTHER, BOTTLE._id, { ...good, stars: 2, name: "Bình" });
  await byLink(TYPED, BOTTLE._id, { ...good, stars: 1, name: "Chi" });
  assert.deepEqual(await call("GET", `/product/${BOTTLE._id}`), { status: 200, rating: null, reviews: [], hasMore: false });
  await approve(rows[0]);
  await approve(rows[1]);
  const shown = await call("GET", `/product/${BOTTLE._id}`);
  assert.deepEqual(shown.rating, { count: 2, average: 3.5 });
  assert.deepEqual(Object.keys(shown.reviews[0]).sort(), ["_id", "name", "reply", "stars", "text", "writtenAt"]);
  assert.ok(!JSON.stringify(shown).includes(DELIVERED._id) && !JSON.stringify(shown).includes(DELIVERED.trackingKey));
  assert.equal((await call("GET", "/product/nothing")).status, 404);
  assert.equal((await call("GET", `/product/${BOTTLE._id}?skip=1`)).reviews.length, 1);
  assert.equal((await call("GET", `/product/${BOTTLE._id}?skip[$gt]=1`)).reviews.length, 2);
});

test("products carry a rating only when they have approved reviews", async () => {
  await byLink(DELIVERED, BOTTLE._id, { ...good, stars: 4 });
  assert.deepEqual(await withRatings([BOTTLE, GLASS]), [BOTTLE, GLASS]);
  await approve(rows[0]);
  assert.deepEqual(await withRatings([BOTTLE, GLASS]), [{ ...BOTTLE, rating: { count: 1, average: 4 } }, GLASS]);
  const { aggregate } = reviewModel;
  reviewModel.aggregate = async () => { throw new Error("offline"); };
  assert.deepEqual(await withRatings([BOTTLE]), [BOTTLE]);
  reviewModel.aggregate = aggregate;
});

test("only the shop approves, hides and answers", async () => {
  await byLink(DELIVERED, BOTTLE._id);
  const path = `/admin/${rows[0]._id}`;
  const change = { status: "APPROVED", version: 1 };
  for (const [as, status] of [[undefined, 401], ["buyer", 403]]) {
    assert.equal((await call("GET", "/admin", { as })).status, status);
    assert.equal((await call("PUT", path, { as, body: change })).status, status);
    assert.equal((await call("PUT", `${path}/reply`, { as, body: { text: "x" } })).status, status);
  }
  assert.equal(rows[0].status, "PENDING");
  assert.equal((await call("PUT", path, { as: "owner", body: change })).status, "APPROVED");
  assert.equal((await call("PUT", `${path}/reply`, { as: "owner", body: { text: "Cảm ơn bạn." } })).reply, "Cảm ơn bạn.");
  assert.equal((await call("GET", `/product/${BOTTLE._id}`)).reviews[0].reply, "Cảm ơn bạn.");
});

test("the shop cannot approve words that were changed after it read them", async () => {
  await byLink(DELIVERED, BOTTLE._id);
  const read = { ...rows[0] };
  await byLink(DELIVERED, BOTTLE._id, { ...good, text: "Khác hẳn." });
  assert.equal((await approve(read)).status, 409);
  assert.equal((await approve(rows[0], { version: { $gt: 0 } })).status, 400);
  assert.equal(rows[0].status, "PENDING");
  assert.equal((await approve({ _id: "64c000000000000000000099", version: 1 })).status, 404);
});

test("hiding needs a reason, and an unhappy buyer is not one", async () => {
  await byLink(DELIVERED, BOTTLE._id, { ...good, stars: 1 });
  for (const reason of [undefined, "BAD", "LOW_STARS"]) assert.equal((await approve(rows[0], { status: "HIDDEN", reason })).status, 400);
  assert.equal((await approve(rows[0], { status: "HIDDEN", reason: "SPAM" })).status, "HIDDEN");
  const { items } = await call("GET", `/order/${DELIVERED.trackingKey}`);
  assert.deepEqual([items[0].review.status, items[0].review.hideReason], ["HIDDEN", "SPAM"]); // the buyer is told
  assert.equal((await approve(rows[0])).hideReason, null); // and it can come back
});

test("the waiting list goes by time, whatever the stars", async () => {
  const written = [[DELIVERED, 5, 1], [OTHER, 1, 2], [TYPED, 3, 3]];
  for (const [order, stars, day] of [...written].reverse()) await saveReview(await orderByKey(order.trackingKey), BOTTLE._id, { ...good, stars }, new Date(Date.UTC(2027, 0, day)));
  const list = await call("GET", "/admin?stars=5", { as: "owner" });
  assert.deepEqual(list.reviews.map(({ stars }) => stars), [5, 1, 3]);
  assert.deepEqual(list.counts, { PENDING: 3, APPROVED: 0, HIDDEN: 0 });
  assert.equal(list.reviews[0].order.code, "0000A1");
  assert.equal((await call("GET", "/admin?status=ALL", { as: "owner" })).status, 400);
});

test("the shop's chat gets the same message for any stars, and approves from there", async () => {
  await byLink(DELIVERED, BOTTLE._id, { ...good, stars: 1, text: "Dòng 1\nDòng 2" });
  const [row] = rows;
  const text = reviewMessage({ review: row, product: BOTTLE, code: "0000A1" });
  assert.match(text, /^Đánh giá mới, đơn #0000A1\nChai 700ml: 1\/5 sao\nTuấn Anh: Dòng 1 \/ Dòng 2\n/);
  assert.equal(reviewMessage({ review: { ...row, stars: 5 }, product: BOTTLE, code: "0000A1" }), text.replace("1/5", "5/5"));
  const said = [];
  const bot = { answerCallbackQuery: async (id, { text: words }) => said.push(words), editMessageReplyMarkup: async () => {} };
  const message = { chat: { id: 1 }, message_id: 2 };
  const data = reviewButtons(row).inline_keyboard[0][0].callback_data;
  assert.ok(data.length <= 64);
  assert.equal(await handleReviewPress(bot, { id: "q", data: "os:something", message }), false);
  assert.equal(await handleReviewPress(bot, { id: "q", data: data.replace(/.$/, (last) => (last === "0" ? "1" : "0")), message }), true);
  assert.equal(rows[0].status, "PENDING");
  await handleReviewPress(bot, { id: "q", data, message });
  assert.equal(rows[0].status, "APPROVED");
  // The button belongs to the words above it.
  await byLink(DELIVERED, BOTTLE._id, { ...good, text: "Đã sửa." });
  await handleReviewPress(bot, { id: "q", data, message });
  assert.equal(rows[0].status, "PENDING");
  assert.deepEqual(said.map((words) => words.slice(0, 8)), ["Nút này ", "Đã đăng ", "Khách vừ"]);
});
