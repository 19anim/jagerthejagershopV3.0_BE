const test = require("node:test");
const assert = require("node:assert/strict");
process.env.ACCESS_TOKEN_SECRET = "test-secret";
const { ShopSetting } = require("../model/shopSetting.model");
const { WARDS, DEFAULT_RATES, feeFor, deliveryConfig, saveRates, estimateDelivery, signQuote, readQuote } = require("./delivery.service");

const stored = (delivery) => { ShopSetting.findOne = () => ({ lean: async () => (delivery ? { delivery } : null) }); };

test("every ward of the city is there once, with a distance", () => {
  assert.equal(WARDS.length, 168);
  assert.equal(new Set(WARDS.map(({ name }) => name)).size, 168);
  assert.ok(WARDS.every(({ name, old, district, km }) => name === name.normalize("NFC") && old && district && km > 0));
});

test("the fee is the first stretch and then so much per km", () => {
  assert.equal(feeFor(1.6, DEFAULT_RATES), 14000);
  assert.equal(feeFor(2, DEFAULT_RATES), 14000);
  assert.equal(feeFor(6.1, DEFAULT_RATES), 33000); // 13.711 + 4,1 × 4.742 = 33.153
  assert.equal(feeFor(20, DEFAULT_RATES), 99000);
  assert.equal(feeFor(20.1, DEFAULT_RATES), null);
});

test("a ward is found by its exact new name; far ones wait for the shop", async () => {
  stored(null);
  assert.equal(await estimateDelivery({ ward: "Phường Bến Thành " }), 33000);
  assert.equal(await estimateDelivery({ ward: "Phường Bến Thành".normalize("NFD") }), 33000);
  assert.equal(await estimateDelivery({ ward: "Xã Củ Chi" }), null);
  for (const ward of ["Bến Nghé", "", undefined, { $ne: "" }]) await assert.rejects(estimateDelivery({ ward }), { statusCode: 400 });
});

test("the shop's own rates are used", async () => {
  stored({ firstKm: 3, firstFee: 20000, perKm: 5000, maxKm: 30 });
  assert.equal(await estimateDelivery({ ward: "Phường Bến Thành" }), 36000);
  assert.ok((await estimateDelivery({ ward: "Xã Củ Chi" })) > 100000);
  const { rates, wards } = await deliveryConfig();
  assert.equal(rates.firstFee, 20000);
  assert.equal(wards.find(({ name }) => name === "Phường Bến Thành").fee, 36000);
});

test("only sensible rates are stored", async () => {
  const saved = [];
  ShopSetting.findOneAndUpdate = async (_query, update) => { saved.push(update.$set.delivery); };
  await saveRates({ ...DEFAULT_RATES, firstFee: 0, extra: 1 });
  assert.deepEqual(saved, [{ ...DEFAULT_RATES, firstFee: 0 }]);
  for (const wrong of [{ perKm: -1 }, { perKm: "4742" }, { firstFee: NaN }, { maxKm: 1 }, { maxKm: null }, { firstFee: 9e9 }]) {
    await assert.rejects(saveRates({ ...DEFAULT_RATES, ...wrong }), { statusCode: 400 });
  }
  await assert.rejects(saveRates(undefined), { statusCode: 400 });
  assert.equal(saved.length, 1);
});

test("a quote only holds for its ward, also when the fee is still open", () => {
  const home = { ward: "Phường Bến Thành", address: "12 Lê Lợi" };
  const quote = signQuote(32000, home);
  assert.equal(readQuote(quote, { ...home, address: "14 Lê Lợi" }), 32000);
  assert.throws(() => readQuote(quote, { ward: "Xã Củ Chi" }), { statusCode: 409 });
  assert.throws(() => readQuote("1", home), { statusCode: 409 });
  assert.equal(readQuote(signQuote(null, home), home), null);
});
