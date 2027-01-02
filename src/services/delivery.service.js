const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const productModel = require("../model/product.model");
const { ShopSetting } = require("../model/shopSetting.model");
const { loadSchedule, isDayOff } = require("./schedule.service");
// Every ward of the city since 1 July 2025, with its old names and the road distance from the shop in km,
// measured once on OpenStreetMap data (© OpenStreetMap contributors, ODbL). Measure again if the shop moves.
const WARDS = require("../data/hcmWards.json");
// The 34 provinces with the names they took in. `zone` is GHN's, seen from Ho Chi Minh City: "south" is its
// region 1 (Gia Lai and below), "far" everything north of that.
const PROVINCES = require("../data/provinces.json");

const CITY = PROVINCES[0].name;
const QUOTE_LIFE = "2h";
const DEFAULT_RATES = {
  // GrabExpress "Nhanh" in Ho Chi Minh City, grab.com/vn, updated 8 July 2026.
  firstKm: 2, firstFee: 13711, perKm: 4742, maxKm: 20,
  // The slower and cheaper GrabExpress ("Tiết Kiệm" on the same page): one price up to 5, 10, 15 and 20 km. Grab
  // takes these from 8:00; the shop stops at 14:00, as later ones may find no driver.
  slow: { to5: 19636, to10: 21600, to15: 30436, to20: 36327, perKm: 3927, from: 8, until: 14 },
  // GHN without a contract, ghn.vn/pages/dich-vu-giao-hang, read 31 December 2026. The prices outside the town
  // centres, so the shop does not pay the difference. `surcharge` is GHN's fuel surcharge in percent.
  ghn: { cityFirst: 29000, cityStep: 2500, southFirst: 34000, southStep: 2500, farFirst: 39000, farStep: 5000, surcharge: 10 },
};
const LIMITS = { firstKm: [0, 50], firstFee: [0, 500000], perKm: [0, 100000], maxKm: [1, 300] };
const GHN_LIMITS = Object.fromEntries(Object.keys(DEFAULT_RATES.ghn).map((key) => [key, key === "surcharge" ? [0, 100] : [0, 500000]]));
const SLOW_LIMITS = Object.fromEntries(Object.keys(DEFAULT_RATES.slow).map((key) => [key, ["from", "until"].includes(key) ? [0, 24] : [0, 500000]]));
const VN_OFFSET_MS = 7 * 3600000;
// How much weight GHN's first price covers. After that every started 500 g counts.
const FIRST_GRAMS = { city: 3000, south: 500, far: 500 };
const STEP_GRAMS = 500;

const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const round = (fee) => Math.round(fee / 1000) * 1000;

const grabFee = (km, { firstKm, firstFee, perKm }) => round(firstFee + Math.max(km - firstKm, 0) * perKm);
const slowFee = (km, { slow }) => {
  const step = [5, 10, 15, 20].find((most) => km <= most);
  return round(step ? slow[`to${step}`] : slow.to20 + (km - 20) * slow.perKm);
};
// Whether the shop takes 4-hour orders now, by the clock in Vietnam.
const isSlowOpen = ({ slow }, now = new Date()) => {
  const local = new Date(now.getTime() + VN_OFFSET_MS);
  const hour = local.getUTCHours() + local.getUTCMinutes() / 60;
  return hour >= slow.from && hour < slow.until;
};
const ghnFee = (zone, grams, { ghn }) => {
  const steps = Math.ceil(Math.max(grams - FIRST_GRAMS[zone], 0) / STEP_GRAMS);
  return round((ghn[`${zone}First`] + steps * ghn[`${zone}Step`]) * (1 + ghn.surcharge / 100));
};

// A wrapped glass bottle: 700ml is about 1,4 kg, one litre about 2 kg. Anything without a volume counts as 500 g.
const gramsOf = (vol) => {
  const match = String(vol || "").toLowerCase().match(/(\d+(?:[.,]\d+)?)\s*(ml|cl|l)/);
  if (!match) return 500;
  return Math.round(Number(match[1].replace(",", ".")) * { ml: 1, cl: 10, l: 1000 }[match[2]] * 1.9 + 60);
};

const loadRates = async () => {
  const saved = (await ShopSetting.findOne({ key: "main" }).lean())?.delivery;
  return { ...DEFAULT_RATES, ...saved, slow: { ...DEFAULT_RATES.slow, ...saved?.slow }, ghn: { ...DEFAULT_RATES.ghn, ...saved?.ghn } };
};

// Who brings goods of this weight to a ward of the city, and for how much. GHN takes the wards beyond the
// table; for the islands the shop tells the buyer the fee (null).
const cityDelivery = ({ name, km }, grams, rates) => {
  if (km <= rates.maxKm) return { by: "GRAB", fee: grabFee(km, rates) };
  return { by: "GHN", fee: name.startsWith("Đặc khu") ? null : ghnFee("city", grams, rates) };
};

// The GHN fees here are for the lightest parcel.
const withFees = (rates) => ({
  rates,
  wards: WARDS.map((ward) => ({ ...ward, ...cityDelivery(ward, 0, rates) })),
  provinces: PROVINCES.map((province) => ({ ...province, fee: ghnFee(province.zone, 0, rates) })),
});
const deliveryConfig = async () => withFees(await loadRates());

const cleanNumbers = (body, limits) =>
  Object.fromEntries(Object.entries(limits).map(([key, [min, max]]) => {
    const value = body?.[key];
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) throw fail(400, "Bảng giá giao hàng không hợp lệ.");
    return [key, value];
  }));

const saveRates = async (body) => {
  const rates = { ...cleanNumbers(body, LIMITS), slow: cleanNumbers(body?.slow, SLOW_LIMITS), ghn: cleanNumbers(body?.ghn, GHN_LIMITS) };
  if (rates.maxKm < rates.firstKm) throw fail(400, "Quãng đường xa nhất phải lớn hơn chặng đầu.");
  if (rates.slow.until <= rates.slow.from) throw fail(400, "Giờ ngừng nhận đơn 4 tiếng phải sau giờ bắt đầu.");
  await ShopSetting.findOneAndUpdate({ key: "main" }, { $set: { delivery: rates } }, { upsert: true, setDefaultsOnInsert: true });
  return withFees(rates);
};

const clean = (text) => String(text || "").normalize("NFC").trim();
// Anything that is not another province is the city, as in addresses saved before other provinces were served.
const provinceOf = ({ city } = {}) => PROVINCES.find(({ name }) => name === clean(city)) || PROVINCES[0];

const cleanItems = (items) => {
  if (!Array.isArray(items) || items.length > 200) throw fail(400, "Giỏ hàng không hợp lệ.");
  return items.map((item) => {
    const _id = String(item?._id);
    const quantity = Number(item?.quantity);
    if (!/^[a-f0-9]{24}$/i.test(_id) || !Number.isInteger(quantity) || quantity < 1) throw fail(400, "Giỏ hàng không hợp lệ.");
    return { _id, quantity };
  });
};

const weigh = async (items) => {
  const wanted = cleanItems(items);
  const products = await productModel.find({ _id: { $in: wanted.map(({ _id }) => _id) } });
  const volumes = new Map(products.map((product) => [String(product._id), product.vol]));
  return wanted.reduce((sum, { _id, quantity }) => sum + gramsOf(volumes.get(_id)) * quantity, 0);
};

// { by, fee, grams } for an address and a cart. `fee` is null when the shop has to tell it. `slow` is the 4-hour
// delivery { by, fee, grams, open, isDayOff, from, until }, only where Grab goes and where it costs less than the fast one.
const estimateDelivery = async (address, items = []) => {
  const { name, zone } = provinceOf(address);
  const rates = await loadRates();
  if (name !== CITY) {
    const grams = await weigh(items);
    return { by: "GHN", fee: ghnFee(zone, grams, rates), grams };
  }
  const ward = WARDS.find((one) => one.name === clean(address?.ward));
  if (!ward) throw fail(400, "Vui lòng chọn phường / xã trong danh sách.");
  const grams = ward.km > rates.maxKm ? await weigh(items) : null;
  const fast = { ...cityDelivery(ward, grams, rates), grams };
  const fee = slowFee(ward.km, rates);
  if (fast.by !== "GRAB" || fee >= fast.fee) return fast;
  const { from, until } = rates.slow;
  const isOff = isDayOff(await loadSchedule());
  return { ...fast, slow: { by: "GRAB_4H", fee, grams, open: !isOff && isSlowOpen(rates), isDayOff: isOff, from, until } };
};

// The fee shown to the buyer comes back with the order, so it is signed for what it depends on: the ward
// inside the city, the province elsewhere, and for GHN the goods too.
const secret = () => `${process.env.ACCESS_TOKEN_SECRET}:delivery`;
const target = (by, address, items) => {
  const { name } = provinceOf(address);
  const goods = by === "GHN" ? cleanItems(items).map(({ _id, quantity }) => `${_id}:${quantity}`).sort() : [];
  return crypto.createHash("sha256").update(JSON.stringify([name, name === CITY ? clean(address?.ward) : "", goods])).digest("hex");
};

const signQuote = ({ by, fee, grams }, address, items = []) =>
  jwt.sign({ by, fee, grams, to: target(by, address, items) }, secret(), { algorithm: "HS256", expiresIn: QUOTE_LIFE });

const readQuote = (quote, address, items = []) => {
  let decoded;
  try {
    decoded = jwt.verify(quote, secret(), { algorithms: ["HS256"] });
  } catch (error) {
    throw fail(409, "Phí giao hàng đã cập nhật, vui lòng xem lại tổng tiền rồi đặt lại.");
  }
  const { by, fee, grams, to } = decoded;
  if (to !== target(by, address, items)) throw fail(409, "Giỏ hàng hoặc địa chỉ đã thay đổi, vui lòng xem lại phí giao rồi đặt lại.");
  return { by, fee, grams };
};

// A 4-hour quote made just before closing time must not get through after it.
const checkSlowOpen = async (by, now) => {
  if (by !== "GRAB_4H") return;
  const [rates, schedule] = await Promise.all([loadRates(), loadSchedule()]);
  if (isDayOff(schedule, now)) throw fail(409, "Hôm nay shop nghỉ nên không giao trong 4 tiếng được. Vui lòng xem lại cách giao rồi đặt lại.");
  if (!isSlowOpen(rates, now)) throw fail(409, `Giao trong 4 tiếng chỉ nhận đơn từ ${rates.slow.from}h đến ${rates.slow.until}h. Vui lòng xem lại phí giao nhanh rồi đặt lại.`);
};

module.exports = { WARDS, PROVINCES, DEFAULT_RATES, grabFee, slowFee, isSlowOpen, checkSlowOpen, ghnFee, gramsOf, deliveryConfig, saveRates, estimateDelivery, signQuote, readQuote };
