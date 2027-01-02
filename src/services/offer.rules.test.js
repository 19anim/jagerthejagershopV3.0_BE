const test = require("node:test");
const assert = require("node:assert/strict");
const { describeCombo, isOnDay, priceCart, suggestCombo, tiersOf } = require("./offer.rules");

const product = (n, price, more = {}) => ({ _id: String(n).padStart(24, "0"), name: `Chai ${n}`, priceInInteger: price, stock: 50, ...more });
const mini = product(1, 60000);
const small = product(2, 150000);
const big = product(3, 530000, { quantityPrices: [{ from: 6, price: 500000 }, { from: 12, price: 480000 }] });
const products = new Map([mini, small, big].map((one) => [one._id, one]));
const line = ({ _id, name, priceInInteger, quantityPrices }, quantity) => ({ item: _id, quantity, name, price: priceInInteger, quantityPrices });
let made = 0;
const combo = (price, ...parts) => describeCombo({ _id: `c${(made += 1)}`, name: `Combo ${made}`, price, items: parts.map(([one, quantity]) => ({ product: one._id, quantity })) }, products);
const sum = (list, value) => list.reduce((total, one) => total + value(one), 0);

test("without offers the goods cost what they always did", () => {
  const { total, discount, offers, lines } = priceCart([line(mini, 3), line(small, 1)]);
  assert.deepEqual([total, discount, offers], [330000, 0, []]);
  assert.deepEqual(lines.map(({ amount }) => amount), [180000, 150000]);
});

test("a combo is found in the cart, as often as it fits, and the rest keeps its price", () => {
  const gift = combo(180000, [mini, 1], [small, 1]); // 210.000 apart
  const { total, offers, lines } = priceCart([line(mini, 3), line(small, 2)], [gift]);
  assert.equal(total, 2 * 180000 + 60000);
  assert.deepEqual(offers, [{ kind: "COMBO", ref: gift.id, name: gift.name, count: 2, saving: 60000 }]);
  assert.equal(sum(lines, ({ amount }) => amount), total);
  assert.equal(priceCart([line(mini, 3)], [gift]).discount, 0); // half a combo is none
});

test("a quantity price counts for every bottle once there are enough", () => {
  assert.equal(priceCart([line(big, 5)]).total, 5 * 530000);
  const { total, offers } = priceCart([line(big, 7)]);
  assert.equal(total, 7 * 500000);
  assert.deepEqual(offers, [{ kind: "QUANTITY", ref: big._id, name: "Chai 3", count: 7, from: 6, unitPrice: 500000, saving: 210000 }]);
  assert.equal(priceCart([line(big, 12)]).total, 12 * 480000);
});

test("a bottle counts for one offer, and the buyer gets the cheaper way", () => {
  const pair = combo(550000, [big, 1], [mini, 1]); // 590.000 apart
  // 6 big and 1 mini: the combo would break up the six.
  const six = priceCart([line(big, 6), line(mini, 1)], [pair]);
  assert.deepEqual([six.total, six.offers.map(({ kind }) => kind)], [6 * 500000 + 60000, ["QUANTITY"]]);
  // 7 big and 1 mini: both fit.
  const seven = priceCart([line(big, 7), line(mini, 1)], [pair]);
  assert.deepEqual([seven.total, seven.offers.map(({ kind, count }) => [kind, count])], [550000 + 6 * 500000, [["COMBO", 1], ["QUANTITY", 6]]]);
});

test("of two combos that share a bottle the cheaper mix wins", () => {
  const a = combo(560000, [big, 1], [mini, 1]);
  const b = combo(640000, [big, 1], [small, 1]); // saves 40.000
  assert.deepEqual(priceCart([line(big, 1), line(mini, 1), line(small, 1)], [a, b]).offers.map(({ ref }) => ref), [b.id]);
  assert.equal(priceCart([line(big, 2), line(mini, 1), line(small, 1)], [a, b]).total, 560000 + 640000);
  // The one that saves most alone is not always part of the best mix.
  const greedy = combo(155000, [mini, 2], [small, 1]); // saves 115.000
  const one = combo(140000, [mini, 1], [small, 1]); // saves 70.000
  assert.equal(priceCart([line(mini, 2), line(small, 2)], [greedy, one]).total, 2 * 140000);
});

test("an offer that is not cheaper is not used", () => {
  const dear = combo(700000, [big, 1], [mini, 1]);
  const same = combo(590000, [big, 1], [mini, 1]);
  const sixes = combo(3010000, [big, 6]); // dearer than the quantity price for 6
  assert.equal(priceCart([line(big, 6), line(mini, 1)], [dear, same, sixes]).offers.some(({ kind }) => kind === "COMBO"), false);
  assert.deepEqual(tiersOf({ price: 490000, quantityPrices: big.quantityPrices }), [{ from: 12, price: 480000 }]); // the shop lowered the price since
  assert.equal(describeCombo({ _id: "x", name: "x", price: 1, items: [{ product: "gone", quantity: 2 }] }, products), null);
});

test("the numbers always add up, whatever is in the cart", () => {
  const combos = [combo(100001, [mini, 2]), combo(199999, [mini, 1], [small, 1]), combo(1111111, [big, 2], [mini, 1]), combo(790000, [big, 1], [small, 2])];
  for (let m = 0; m <= 5; m += 1) for (let s = 0; s <= 4; s += 1) for (let b = 0; b <= 8; b += 1) {
    const lines = [line(mini, m), line(small, s), line(big, b)].filter(({ quantity }) => quantity > 0);
    const { total, subtotal, discount, offers, lines: priced } = priceCart(lines, combos);
    assert.equal(sum(priced, ({ amount }) => amount), total);
    assert.equal(sum(offers, ({ saving }) => saving), discount);
    assert.equal(subtotal - discount, total);
    assert.ok(total <= priceCart(lines).total); // combos never make it dearer
    for (const { amount } of priced) assert.ok(Number.isInteger(amount) && amount >= 0);
    for (const { saving } of offers) assert.ok(saving > 0);
  }
});

test("a huge cart with many combos still gets an answer quickly", () => {
  const many = Array.from({ length: 30 }, (_, i) => combo(100000 + i * 10, [mini, 1 + (i % 3)], [small, 1 + (i % 2)]));
  const from = Date.now();
  const { total, subtotal } = priceCart([line(mini, 9999), line(small, 9999)], many);
  assert.ok(total < subtotal);
  assert.ok(Date.now() - from < 2000);
});

test("days include the first and the last", () => {
  const days = { startDay: "2027-01-18", endDay: "2027-02-05" };
  assert.deepEqual(["2027-01-17", "2027-01-18", "2027-02-05", "2027-02-06"].map((today) => isOnDay(days, today)), [false, true, true, false]);
  assert.equal(isOnDay({ startDay: null, endDay: null }, "2027-01-01"), true);
});

test("the suggestion is a combo that is at least half there", () => {
  const gift = combo(700000, [big, 1], [small, 1], [mini, 1]); // 740.000 apart
  const near = suggestCombo([line(big, 1), line(small, 1)], [gift]);
  assert.equal(near.combo.id, gift.id);
  assert.deepEqual(near.missing.map(({ product: { _id }, quantity }) => [_id, quantity]), [[mini._id, 1]]);
  assert.equal(near.saving, 40000);
  assert.equal(near.extra, 20000);
  assert.equal(suggestCombo([line(mini, 1)], [gift]), null); // two of three are missing
  assert.equal(suggestCombo([line(mini, 1), line(small, 1), line(big, 1)], [gift]), null); // complete
  assert.equal(suggestCombo([], [gift]), null);
});

test("no suggestion for bottles that are sold out or that save nothing", () => {
  const few = new Map([...products, [mini._id, { ...mini, stock: 1 }]]);
  const pair = describeCombo({ _id: "p", name: "p", price: 560000, items: [{ product: big._id, quantity: 1 }, { product: mini._id, quantity: 1 }] }, few);
  assert.equal(suggestCombo([line(big, 1)], [pair]).saving, 30000);
  assert.equal(suggestCombo([line(big, 2), line(mini, 1)], [pair]), null); // the only mini is in the cart already
  // Taking a sixth bottle out of the quantity price costs more than the combo saves.
  const roomy = describeCombo({ _id: "q", name: "q", price: 560000, items: [{ product: big._id, quantity: 1 }, { product: mini._id, quantity: 1 }] }, products);
  assert.equal(suggestCombo([line(big, 6)], [roomy]), null);
});
