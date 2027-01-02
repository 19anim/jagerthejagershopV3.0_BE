const test = require("node:test");
const assert = require("node:assert/strict");
const orderModel = require("../model/order.model");
const { DESIGNS, LIMITS, readGift, showCard, cardYear } = require("./gift.service");

const written = { to: "Dì Bảy", from: "Tuấn", wish: "Năm mới cầu vừa đủ xài", design: "mai" };

test("an order without a card stays without one", () => {
  assert.equal(readGift(undefined), null);
  assert.equal(readGift(null), null);
});

test("a card keeps what was written and gets a key that cannot be guessed", () => {
  const { key, ...rest } = readGift({ ...written, key: "chosen-by-buyer-", extra: 1 });
  assert.deepEqual(rest, written);
  assert.match(key, /^[\w-]{16}$/);
  assert.notEqual(key, "chosen-by-buyer-");
  assert.equal(new Set(Array.from({ length: 50 }, () => readGift(written).key)).size, 50);
  for (const design of DESIGNS) assert.equal(readGift({ ...written, design }).design, design);
});

test("the text is plain: one line for names, tidy lines for the wish, nothing hidden", () => {
  const gift = readGift({ ...written, to: "  Dì\n Bảy\u202e ", wish: "Dòng một \r\n\r\n\n  Dòng\u0000 hai\u200b  \n" });
  assert.equal(gift.to, "Dì Bảy");
  assert.equal(gift.wish, "Dòng một\nDòng hai");
  assert.equal(readGift({ ...written, from: "Tua\u0302\u0301n" }).from, "Tu\u1ea5n"); // accents typed apart
  assert.equal(readGift({ ...written, wish: "<b>Chúc</b>" }).wish, "<b>Chúc</b>"); // shown as it is, never as HTML
});

test("a card that is not complete, too long or of an unknown design is refused", () => {
  const wrong = [
    { to: "" }, { from: " \n" }, { wish: "" }, { to: { $ne: 1 } }, { to: "a".repeat(LIMITS.to + 1) }, { wish: "a".repeat(LIMITS.wish + 1) },
    { wish: "a\nb\nc\nd\ne\nf\ng" }, { design: "hoa-dao" }, { design: undefined }, { phone: "abc" }, { phone: "123" },
  ];
  for (const some of wrong) assert.throws(() => readGift({ ...written, ...some }), { statusCode: 400 }, JSON.stringify(some));
  for (const raw of ["text", 1, [], {}]) assert.throws(() => readGift(raw), { statusCode: 400 });
  assert.equal(readGift({ ...written, wish: "a".repeat(LIMITS.wish) }).wish.length, LIMITS.wish);
});

test("the giver may leave a phone number", () => {
  assert.equal(readGift({ ...written, phone: "090 000.0001" }).phone, "0900000001");
  assert.equal(readGift({ ...written, phone: "+84900000001" }).phone, "84900000001");
  assert.ok(!("phone" in readGift({ ...written, phone: "" })));
});

test("the year on the card is the coming Tết", () => {
  assert.equal(cardYear("2026-12-20T05:00:00Z"), 2027);
  assert.equal(cardYear("2026-12-31T18:00:00Z"), 2027);
  assert.equal(cardYear("2027-02-05T05:00:00Z"), 2027);
});

test("the link shows the card and nothing else of the order", async () => {
  let asked;
  orderModel.findOne = (query) => {
    asked = query;
    const gift = { ...written, phone: "0900000001", key: "abcdefghij_-1234" };
    const order = { _id: "x", total: "882.000", phoneNumber: 900000001, address: "12 Lê Lợi", trackingKey: "secret", createdAt: new Date("2027-01-18"), gift };
    return { select: () => ({ lean: async () => (query["gift.key"] === gift.key ? order : null) }) };
  };
  assert.deepEqual(await showCard("abcdefghij_-1234"), { ...written, year: 2027 });
  assert.deepEqual(asked, { "gift.key": "abcdefghij_-1234" });
  for (const key of ["AAAAAAAAAAAAAAAA", "", "short", undefined, { $ne: null }]) await assert.rejects(showCard(key), { statusCode: 404 });
});
