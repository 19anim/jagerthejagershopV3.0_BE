const test = require("node:test");
const assert = require("node:assert/strict");
process.env.ACCESS_TOKEN_SECRET = "test-secret";
const productModel = require("../model/product.model");
const { ShopSetting } = require("../model/shopSetting.model");
const { WARDS, PROVINCES, DEFAULT_RATES, grabFee, slowFee, isSlowOpen, checkSlowOpen, ghnFee, gramsOf, deliveryConfig, saveRates, estimateDelivery, signQuote, readQuote } = require("./delivery.service");

const stored = (delivery) => { ShopSetting.findOne = () => ({ lean: async () => (delivery ? { delivery } : null) }); };
const [bottle, mini] = ["64b000000000000000000001", "64b000000000000000000002"];
productModel.find = async ({ _id }) => [{ _id: bottle, vol: "700ml" }, { _id: mini, vol: "20ml" }].filter((one) => _id.$in.includes(one._id));
const cart = (quantity, _id = bottle) => [{ _id, quantity }];

test("every ward of the city and every province is there once", () => {
  assert.equal(WARDS.length, 168);
  assert.equal(new Set(WARDS.map(({ name }) => name)).size, 168);
  assert.ok(WARDS.every(({ name, old, district, km }) => name === name.normalize("NFC") && old && district && km > 0));
  assert.equal(PROVINCES.length, 34);
  assert.equal(new Set(PROVINCES.map(({ name }) => name)).size, 34);
  assert.ok(PROVINCES.every(({ name }) => name === name.normalize("NFC")));
  assert.deepEqual(["city", "south", "far"].map((zone) => PROVINCES.filter((one) => one.zone === zone).length), [1, 11, 22]);
});

test("Grab: the first stretch and then so much per km", () => {
  assert.equal(grabFee(1.6, DEFAULT_RATES), 14000);
  assert.equal(grabFee(2, DEFAULT_RATES), 14000);
  assert.equal(grabFee(6.1, DEFAULT_RATES), 33000); // 13.711 + 4,1 × 4.742 = 33.153
});

test("GHN: the first weight, then every started 500 g, plus the fuel surcharge", () => {
  assert.equal(ghnFee("south", 500, DEFAULT_RATES), 37000); // 34.000 + 10%
  assert.equal(ghnFee("south", 501, DEFAULT_RATES), 40000); // 36.500 + 10% = 40.150
  assert.equal(ghnFee("far", 1390, DEFAULT_RATES), 54000); // (39.000 + 2 × 5.000) + 10% = 53.900
  assert.equal(ghnFee("city", 3000, DEFAULT_RATES), 32000);
  assert.equal(ghnFee("city", 3001, DEFAULT_RATES), 35000);
});

test("the weight comes from the volume", () => {
  assert.deepEqual(["700ml", "1000ml", "1 Lít", "70cl", "20ml", "", undefined].map(gramsOf), [1390, 1960, 1960, 1390, 98, 500, 500]);
});

test("inside the city: Grab nearby, GHN beyond the table, the shop for the islands", async () => {
  stored(null);
  const near = { by: "GRAB", fee: 33000, grams: null };
  for (const [address, items] of [[{ ward: "Phường Bến Thành " }, cart(3)], [{ ward: "Phường Bến Thành".normalize("NFD"), city: "Hồ Chí Minh" }]]) {
    const { slow, ...fast } = await estimateDelivery(address, items);
    assert.deepEqual(fast, near);
    assert.equal(slow.fee, 22000);
  }
  assert.deepEqual(await estimateDelivery({ ward: "Xã Củ Chi" }, cart(1)), { by: "GHN", fee: 32000, grams: 1390 });
  assert.deepEqual(await estimateDelivery({ ward: "Xã Củ Chi" }, cart(3)), { by: "GHN", fee: 40000, grams: 4170 }); // (29.000 + 3 × 2.500) + 10%
  assert.equal((await estimateDelivery({ ward: "Đặc khu Côn Đảo" }, cart(1))).fee, null);
  for (const ward of ["Bến Nghé", "", undefined, { $ne: "" }]) await assert.rejects(estimateDelivery({ ward }), { statusCode: 400 });
});

test("other provinces go by GHN, by weight, whatever the ward", async () => {
  stored(null);
  assert.deepEqual(await estimateDelivery({ city: "Đồng Nai", ward: "Trảng Dài" }, cart(1)), { by: "GHN", fee: 43000, grams: 1390 });
  assert.deepEqual(await estimateDelivery({ city: "Hà Nội" }, cart(1)), { by: "GHN", fee: 54000, grams: 1390 });
  assert.equal((await estimateDelivery({ city: "Hà Nội" }, cart(2, mini))).fee, 43000);
  for (const items of [null, {}, [{ _id: { $ne: "" }, quantity: 1 }], cart(0), cart(1.5), cart(1, "x")]) {
    await assert.rejects(estimateDelivery({ city: "Hà Nội" }, items), { statusCode: 400 });
  }
});

test("the shop's own rates are used, and older settings get GHN's defaults", async () => {
  stored({ firstKm: 3, firstFee: 20000, perKm: 5000, maxKm: 30 });
  assert.equal((await estimateDelivery({ ward: "Phường Bến Thành" })).fee, 36000);
  assert.equal((await estimateDelivery({ ward: "Xã Củ Chi" })).by, "GRAB");
  const { rates, wards, provinces } = await deliveryConfig();
  assert.equal(rates.firstFee, 20000);
  assert.deepEqual(rates.ghn, DEFAULT_RATES.ghn);
  assert.equal(wards.find(({ name }) => name === "Phường Bến Thành").fee, 36000);
  assert.equal(provinces.find(({ name }) => name === "Hà Nội").fee, 43000);
});

test("only sensible rates are stored", async () => {
  const saved = [];
  ShopSetting.findOneAndUpdate = async (_query, update) => { saved.push(update.$set.delivery); };
  await saveRates({ ...DEFAULT_RATES, firstFee: 0, extra: 1, ghn: { ...DEFAULT_RATES.ghn, surcharge: 0, extra: 1 } });
  assert.deepEqual(saved, [{ ...DEFAULT_RATES, firstFee: 0, ghn: { ...DEFAULT_RATES.ghn, surcharge: 0 } }]);
  const wrongs = [{ perKm: -1 }, { perKm: "4742" }, { firstFee: NaN }, { maxKm: 1 }, { maxKm: null }, { firstFee: 9e9 }, { ghn: undefined }, { ghn: { ...DEFAULT_RATES.ghn, farStep: -1 } }, { slow: undefined }, { slow: { ...DEFAULT_RATES.slow, until: 25 } }, { slow: { ...DEFAULT_RATES.slow, until: 8 } }];
  for (const wrong of wrongs) await assert.rejects(saveRates({ ...DEFAULT_RATES, ...wrong }), { statusCode: 400 });
  await assert.rejects(saveRates(undefined), { statusCode: 400 });
  assert.equal(saved.length, 1);
});

test("a Grab quote holds for its ward, whatever is in the cart", () => {
  const home = { ward: "Phường Bến Thành", address: "12 Lê Lợi" };
  const quote = signQuote({ by: "GRAB", fee: 32000, grams: null }, home, cart(1));
  assert.deepEqual(readQuote(quote, { ...home, address: "14 Lê Lợi" }, cart(5)), { by: "GRAB", fee: 32000, grams: null });
  assert.throws(() => readQuote(quote, { ward: "Xã Củ Chi" }, cart(1)), { statusCode: 409 });
  assert.throws(() => readQuote(quote, { ...home, city: "Hà Nội" }, cart(1)), { statusCode: 409 });
  assert.throws(() => readQuote("1", home, cart(1)), { statusCode: 409 });
});

test("a GHN quote holds for its province and its goods", () => {
  const home = { city: "Hà Nội", ward: "Cầu Giấy" };
  const quote = signQuote({ by: "GHN", fee: 54000, grams: 1390 }, home, [...cart(1), ...cart(2, mini)]);
  assert.equal(readQuote(quote, { ...home, ward: "Ba Đình" }, [...cart(2, mini), ...cart(1)]).fee, 54000);
  assert.throws(() => readQuote(quote, home, cart(6)), { statusCode: 409 });
  assert.throws(() => readQuote(quote, { ...home, city: "Đồng Nai" }, [...cart(1), ...cart(2, mini)]), { statusCode: 409 });
});

const at = (time) => new Date(`2027-01-18T${time}+07:00`);

test("4 hours: one price for each stretch, and only where it is cheaper than the fast one", async () => {
  stored(null);
  assert.deepEqual([1, 5, 5.1, 10, 15, 20, 30].map((km) => slowFee(km, DEFAULT_RATES)), [20000, 20000, 22000, 22000, 30000, 36000, 76000]);
  const nearest = WARDS.reduce((best, ward) => (ward.km < best.km ? ward : best));
  assert.equal("slow" in (await estimateDelivery({ ward: nearest.name })), false);
  assert.equal("slow" in (await estimateDelivery({ ward: "Xã Củ Chi" }, cart(1))), false);
  assert.equal("slow" in (await estimateDelivery({ city: "Hà Nội" }, cart(1))), false);
});

test("4 hours: taken from 8:00 until 14:00 in Vietnam, whatever the server's clock", async () => {
  const open = (time) => isSlowOpen(DEFAULT_RATES, at(time));
  assert.deepEqual(["00:30", "07:59", "08:00", "13:59", "14:00", "23:00"].map((time) => open(`${time}:59`)), [false, false, true, true, false, false]);
  stored({ slow: { until: 12 } });
  await checkSlowOpen("GRAB_4H", at("11:59:00"));
  await assert.rejects(checkSlowOpen("GRAB_4H", at("12:00:00")), { statusCode: 409, message: /8h đến 12h/ });
  await checkSlowOpen("GRAB", at("20:00:00"));
});
