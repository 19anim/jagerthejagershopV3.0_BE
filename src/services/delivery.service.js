const crypto = require("crypto");
const jwt = require("jsonwebtoken");

const STORE_ADDRESS =
  "304/50/16 Đường Nguyễn Thượng Hiền, Phường 05, Quận Phú Nhuận, Hồ Chí Minh, Việt Nam";
const QUOTE_LIFE = "2h";

const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });

const estimateDelivery = async ({ receipentName, phoneNumber, address, ward, district, city } = {}) => {
  if (!receipentName || !phoneNumber || !address || !ward || !district) {
    throw fail(400, "Vui lòng nhập đầy đủ địa chỉ giao hàng.");
  }

  if (!process.env.AHAMOVE_API_URL || !process.env.AHAMOVE_ACCESS_TOKEN) {
    throw fail(503, "Dịch vụ giao hàng chưa được cấu hình.");
  }

  const destination = `${address}, ${ward}, ${district}, ${city || "Hồ Chí Minh"}, Việt Nam`;
  const payload = {
    method_id: "GPQB",
    method_type: "cash",
    remarks: "",
    payment_method: "CASH_BY_RECIPIENT",
    order_time: 0,
    path: [
      {
        lat: 10.805882,
        lng: 106.684421,
        address: STORE_ADDRESS,
        short_address: STORE_ADDRESS,
        types: ["Feature"],
        name: "JagerTheJager",
        mobile: "0927183879",
        adr_source: "pelias",
      },
      {
        address: destination,
        short_address: destination,
        types: ["Feature"],
        name: receipentName,
        mobile: phoneNumber,
        cod: 0,
        adr_source: "pelias",
        item_description: "Khác",
        item_descriptions: [{ code: "other", keyword: "Khác", group: "other" }],
        item_value: 0,
      },
    ],
    images: [],
    package_detail: [],
    services: [{ _id: "SGN-BIKE", requests: [{ _id: "SGN-BIKE-INSURANCE" }] }],
    token: process.env.AHAMOVE_ACCESS_TOKEN,
  };

  let response, data;
  try {
    response = await fetch(process.env.AHAMOVE_API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    data = await response.json();
  } catch (error) {
    throw fail(502, "Không thể kết nối dịch vụ giao hàng.");
  }
  if (!response.ok || !data?.[0]?.total_pay) throw fail(502, "Không thể tính phí giao hàng.");
  return Math.round(data[0].total_pay);
};

// The fee shown to the buyer comes back with the order, so it is signed, for that address only.
const secret = () => `${process.env.ACCESS_TOKEN_SECRET}:delivery`;
const addressKey = ({ address, ward, district, city } = {}) =>
  crypto.createHash("sha256").update(JSON.stringify([address, ward, district, city].map((part) => String(part || "").trim()))).digest("hex");

const signQuote = (fee, userInfor) => jwt.sign({ fee, to: addressKey(userInfor) }, secret(), { algorithm: "HS256", expiresIn: QUOTE_LIFE });

const readQuote = (quote, userInfor) => {
  let decoded;
  try {
    decoded = jwt.verify(quote, secret(), { algorithms: ["HS256"] });
  } catch (error) {
    throw fail(409, "Phí giao hàng đã hết hạn, vui lòng tính lại.");
  }
  if (decoded.to !== addressKey(userInfor)) throw fail(409, "Địa chỉ đã thay đổi, vui lòng tính lại phí giao hàng.");
  return decoded.fee;
};

module.exports = { estimateDelivery, signQuote, readQuote };
