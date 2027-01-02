const test = require("node:test");
const assert = require("node:assert/strict");
const cardModel = require("../model/card.model");
const orderModel = require("../model/order.model");
const { PER_HOUR, HIDE_AT, assertHarmless, currentTet, createCard, openCard, reportCard, listCards, moderateCard } = require("./card.service");
const { cardReportMessage } = require("../telegram/card-message");

const NOW = Date.parse("2027-01-10T05:00:00Z");
const written = { to: "Dì Bảy", from: "Tuấn", wish: "Năm mới cầu vừa đủ xài", design: "mai" };
const chain = (value) => ({ select: () => chain(value), sort: () => chain(value), skip: () => chain(value), limit: () => chain(value), lean: async () => value });

test("a card without an order is stored and thrown away two months after Tết", async (t) => {
  t.mock.method(cardModel, "estimatedDocumentCount", async () => 0);
  const create = t.mock.method(cardModel, "create", async (card) => card);
  const card = await createCard({ ...written, phone: "0900000001", key: "chosen-by-maker-", status: "KEPT" }, { address: "a", now: NOW });
  const saved = create.mock.calls[0].arguments[0];
  assert.deepEqual(saved, { ...written, key: card.key, expiresAt: new Date("2027-04-06T17:00:00Z") }); // no phone, nothing chosen by the maker
  assert.match(card.key, /^[\w-]{16}$/);
  assert.notEqual(card.key, "chosen-by-maker-");
});

test("cards are made from two months before Tết to the full moon after it", async () => {
  const at = (day) => currentTet(Date.parse(`${day}T05:00:00Z`));
  assert.deepEqual(["2026-12-07", "2026-12-08", "2027-02-21", "2027-02-22"].map(at), [undefined, "2027-02-06", "2027-02-06", undefined]);
  await assert.rejects(createCard(written, { now: Date.parse("2027-07-01T05:00:00Z") }), { statusCode: 409 });
});

test("a card holds no link and no phone number", async () => {
  const bad = ["vào https://x.y nhé", "www.lua-dao.abc", "nhận quà ở quatet.vn", "quatet . com", "bit.ly/abc", "ｑｕａ．ｃｏｍ", "gọi 0900 000 001", "zalo 09.00.00.00.01 nha", "０９０００００００１"];
  for (const text of bad) assert.throws(() => assertHarmless([text]), { statusCode: 400 }, text);
  const good = ["An khang.thịnh vượng", "Phát tài.Con chúc ba mẹ", "Chúc mừng năm mới 2027!", "Mùng 1 tháng 1 (6/2/2027)", "Mạnh giỏi...nghen", "Sống lâu 100 tuổi, 1000 niềm vui"];
  for (const text of good) assert.doesNotThrow(() => assertHarmless([text]), text);
  await assert.rejects(createCard({ ...written, to: "0900000001" }, { now: NOW }), { statusCode: 400 });
  await assert.rejects(createCard({ ...written, to: "09000", wish: "00001" }, { now: NOW }), { statusCode: 400 }); // split over the lines
  await assert.rejects(createCard(undefined, { now: NOW }), { statusCode: 400 });
});

test("one address makes only so many in an hour", async (t) => {
  t.mock.method(cardModel, "estimatedDocumentCount", async () => 0);
  t.mock.method(cardModel, "create", async (card) => card);
  const later = NOW + 86400000;
  for (let i = 0; i < PER_HOUR.address; i += 1) await createCard(written, { address: "busy", now: later });
  await assert.rejects(createCard(written, { address: "busy", now: later }), { statusCode: 429 });
  await createCard(written, { address: "other", now: later });
  await createCard(written, { address: "busy", now: later + 3600001 });
});

test("the link of a card shows only the card; that of an order still works", async (t) => {
  const free = { ...written, _id: 1, key: "a".repeat(16), reporters: ["x"], reports: 1, createdAt: new Date(NOW) };
  const find = t.mock.method(cardModel, "findOne", () => chain(free));
  assert.deepEqual(await openCard("a".repeat(16)), { ...written, year: 2027, isFree: true });
  assert.deepEqual(find.mock.calls[0].arguments[0].status, { $ne: "HIDDEN" });
  find.mock.mockImplementation(() => chain(null));
  t.mock.method(orderModel, "findOne", () => chain({ gift: { ...written, phone: "0900000001" }, createdAt: new Date(NOW) }));
  assert.deepEqual(await openCard("b".repeat(16)), { ...written, year: 2027 });
  await assert.rejects(openCard({ $ne: 1 }), { statusCode: 404 });
});

test("the shop hears of the first report, and of the one that hides the card", async (t) => {
  let card = { ...written, _id: 1, status: "LIVE", reports: 0 };
  const update = t.mock.method(cardModel, "findOneAndUpdate", (_filter, change) => {
    card = { ...card, ...change.$set, reports: card.reports + (change.$inc?.reports || 0) };
    return chain(card);
  });
  const key = "c".repeat(16);
  assert.equal((await reportCard(key, { address: "1" })).reports, 1);
  assert.equal(await reportCard(key, { address: "2" }), null);
  assert.equal((await reportCard(key, { address: "3" })).status, "HIDDEN");
  assert.equal(card.reports, HIDE_AT);
  assert.ok(!JSON.stringify(update.mock.calls[0].arguments).includes('"1"')); // not the address itself
  update.mock.mockImplementation(() => chain({ ...card, status: "KEPT", reports: 9 }));
  assert.equal(await reportCard(key), null); // the shop has read it
  update.mock.mockImplementation(() => chain(null));
  assert.equal(await reportCard(key), null); // reported before, or not there
  assert.equal(await reportCard({ $ne: 1 }), null);
});

test("the shop lists what was reported and takes cards down", async (t) => {
  const find = t.mock.method(cardModel, "find", () => chain([]));
  t.mock.method(cardModel, "estimatedDocumentCount", async () => 50);
  t.mock.method(cardModel, "countDocuments", async () => 21);
  const list = await listCards({ tab: { $ne: 1 }, page: "x" });
  assert.deepEqual([list.total, list.pages, list.counts.REPORTED], [50, 2, 21]);
  assert.deepEqual(find.mock.calls[0].arguments[0], { reports: { $gt: 0 }, status: "LIVE" });
  await assert.rejects(moderateCard("d".repeat(16), "LIVE"), { statusCode: 400 });
  t.mock.method(cardModel, "findOneAndUpdate", () => chain(null));
  await assert.rejects(moderateCard("d".repeat(16), "HIDDEN"), { statusCode: 404 });
});

test("the message shows what the card says", () => {
  const text = cardReportMessage({ ...written, wish: "một\nhai", status: "LIVE", reports: 1 });
  assert.match(text, /báo xấu/);
  assert.match(text, /một \/ hai/);
  assert.match(cardReportMessage({ ...written, status: "HIDDEN", reports: 3 }), /tạm gỡ/);
});
