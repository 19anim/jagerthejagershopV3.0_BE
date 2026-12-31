const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const { ShopSetting } = require("../model/shopSetting.model");
// Every ward of the city since 1 July 2025, with its old names and the road distance from the shop in km,
// measured once on OpenStreetMap data (© OpenStreetMap contributors, ODbL). Measure again if the shop moves.
const WARDS = require("../data/hcmWards.json");

const QUOTE_LIFE = "2h";
// GrabExpress "Nhanh" in Ho Chi Minh City, grab.com/vn, updated 8 July 2026. The shop can change it.
const DEFAULT_RATES = { firstKm: 2, firstFee: 13711, perKm: 4742, maxKm: 20 };
const LIMITS = { firstKm: [0, 50], firstFee: [0, 500000], perKm: [0, 100000], maxKm: [1, 300] };

const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });

// Rounded to 1.000đ. null: too far for the table, the shop tells the buyer the fee.
const feeFor = (km, { firstKm, firstFee, perKm, maxKm }) =>
  km > maxKm ? null : Math.round((firstFee + Math.max(km - firstKm, 0) * perKm) / 1000) * 1000;

const loadRates = async () => {
  const doc = await ShopSetting.findOne({ key: "main" }).lean();
  return { ...DEFAULT_RATES, ...doc?.delivery };
};

const withFees = (rates) => ({ rates, wards: WARDS.map((ward) => ({ ...ward, fee: feeFor(ward.km, rates) })) });
const deliveryConfig = async () => withFees(await loadRates());

const saveRates = async (body) => {
  const rates = {};
  for (const [key, [min, max]] of Object.entries(LIMITS)) {
    const value = body?.[key];
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) throw fail(400, "Bảng giá giao hàng không hợp lệ.");
    rates[key] = value;
  }
  if (rates.maxKm < rates.firstKm) throw fail(400, "Quãng đường xa nhất phải lớn hơn chặng đầu.");
  await ShopSetting.findOneAndUpdate({ key: "main" }, { $set: { delivery: rates } }, { upsert: true, setDefaultsOnInsert: true });
  return withFees(rates);
};

const wardName = (ward) => String(ward || "").normalize("NFC").trim();

// The fee for a ward, or null when the shop has to tell it.
const estimateDelivery = async ({ ward } = {}) => {
  const found = WARDS.find(({ name }) => name === wardName(ward));
  if (!found) throw fail(400, "Vui lòng chọn phường / xã trong danh sách.");
  return feeFor(found.km, await loadRates());
};

// The fee shown to the buyer comes back with the order, so it is signed, for that ward only.
const secret = () => `${process.env.ACCESS_TOKEN_SECRET}:delivery`;
const wardKey = ({ ward } = {}) => crypto.createHash("sha256").update(wardName(ward)).digest("hex");

const signQuote = (fee, userInfor) => jwt.sign({ fee, to: wardKey(userInfor) }, secret(), { algorithm: "HS256", expiresIn: QUOTE_LIFE });

const readQuote = (quote, userInfor) => {
  let decoded;
  try {
    decoded = jwt.verify(quote, secret(), { algorithms: ["HS256"] });
  } catch (error) {
    throw fail(409, "Phí giao hàng đã hết hạn, vui lòng mở lại giỏ hàng để cập nhật.");
  }
  if (decoded.to !== wardKey(userInfor)) throw fail(409, "Phường / xã đã thay đổi, vui lòng mở lại giỏ hàng để cập nhật phí.");
  return decoded.fee;
};

module.exports = { WARDS, DEFAULT_RATES, feeFor, deliveryConfig, saveRates, estimateDelivery, signQuote, readQuote };
