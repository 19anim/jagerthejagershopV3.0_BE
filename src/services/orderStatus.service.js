const crypto = require("crypto");
const orderModel = require("../model/order.model");
const statusModel = require("../model/status.model");
const productModel = require("../model/product.model");
const voucherModel = require("../model/voucher.model");

// In the order they normally happen. CANCELLED ends an order for good: the goods are back in stock by then.
const ORDER_STATUSES = ["CREATED", "CONFIRMED", "PAID", "SHIPPING", "COMPLETED", "CANCELLED"];
const SHOP_URL = process.env.SHOP_URL || "https://jagerthejagershop.netlify.app";
const TRACKING_KEY = /^[\w-]{16}$/;

const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });

// Whoever has this key can follow the order without signing in, so it cannot be guessed.
const newTrackingKey = () => crypto.randomBytes(12).toString("base64url");
const trackingUrl = (key) => `${SHOP_URL}/vi/order/${key}`;
const orderCode = (order) => String(order._id).slice(-6).toUpperCase();

// Remembered, so that two requests at once cannot both create a status that is new to the database.
const found = new Map();
const statusDocument = (statusName) => {
  if (!found.has(statusName)) {
    const document = statusModel.findOneAndUpdate({ statusName }, { $setOnInsert: { statusName } }, { new: true, upsert: true }).exec();
    found.set(statusName, document);
    document.catch(() => found.delete(statusName));
  }
  return found.get(statusName);
};

const cleanCarrierCode = (code) => {
  const clean = String(code ?? "").trim().toUpperCase();
  if (!/^[A-Z0-9]{5,20}$/.test(clean)) throw fail(400, "Mã vận đơn chỉ gồm chữ và số, từ 5 đến 20 ký tự.");
  return clean;
};

const giveBack = async ({ items, voucherCode }) => {
  if (items?.length) {
    await productModel.bulkWrite(
      items.map(({ item, quantity }) => ({ updateOne: { filter: { _id: item }, update: { $inc: { stock: quantity, soldAmount: -quantity } } } }))
    );
  }
  if (voucherCode) await voucherModel.updateOne({ code: voucherCode }, { $set: { usedAt: null } });
};

// Moves an order to a status and returns it. Two presses at once count as one, so goods come back only once.
const setOrderStatus = async (orderId, statusName) => {
  if (!ORDER_STATUSES.includes(statusName)) throw fail(400, "Trạng thái đơn hàng không hợp lệ.");
  const [target, cancelled] = await Promise.all([statusDocument(statusName), statusDocument("CANCELLED")]);
  const moved = await orderModel
    .findOneAndUpdate(
      { _id: orderId, status: { $nin: [target._id, cancelled._id] } },
      { $set: { status: [target._id] }, $push: { history: { status: statusName, at: new Date() } } },
      { new: true }
    )
    .populate("status");
  if (moved) {
    if (statusName === "CANCELLED") await giveBack(moved);
    return moved;
  }
  const order = await orderModel.findById(orderId).populate("status");
  if (!order) throw fail(404, "Không tìm thấy đơn hàng.");
  if (order.status[0]?.statusName !== statusName) throw fail(409, "Đơn này đã hủy, không đổi trạng thái được nữa.");
  return order;
};

const setCarrierCode = async (orderId, code) => {
  const order = await orderModel.findByIdAndUpdate(orderId, { $set: { carrierCode: cleanCarrierCode(code) } }, { new: true }).populate("status");
  if (!order) throw fail(404, "Không tìm thấy đơn hàng.");
  return order;
};

// Saved as a number, so the leading 0 is gone: 900000001 -> "090****001".
const maskPhone = (phone) => {
  const digits = String(phone ?? "").replace(/^(84)?(?=\d{9}$)/, "0");
  return digits.length < 7 ? "" : `${digits.slice(0, 3)}****${digits.slice(-3)}`;
};

// What the private link shows. The link may be passed on, so no street and no full phone number.
const trackOrder = async (key) => {
  const order = TRACKING_KEY.test(String(key)) &&
    (await orderModel.findOne({ trackingKey: String(key) }).populate("status").populate({ path: "items.item", select: "name vol image priceInInteger" }).lean());
  if (!order) throw fail(404, "Không tìm thấy đơn hàng.");
  const { createdAt, history = [], items, total, paymentMethod, ward, city, receipentName, phoneNumber } = order;
  const { shippingFee, shippingPending, shippingMethod, carrierCode, voucherCode, voucherDiscount, offers = [], gift, deliveryDay } = order;
  return {
    code: orderCode(order), status: order.status?.[0]?.statusName || "CREATED", createdAt,
    history: history.map(({ status, at }) => ({ status, at })),
    items: items.map(({ item, quantity, price, color }) => ({ item, quantity, price, color })),
    total, paymentMethod, receipentName, phone: maskPhone(gift?.phone || phoneNumber), ward, city,
    shippingFee, shippingPending, shippingMethod, carrierCode: carrierCode || null, voucherCode, voucherDiscount, deliveryDay: deliveryDay || null,
    offers: offers.map(({ kind, name, count, from, saving }) => ({ kind, name, count, from, saving })),
    gift: gift ? { key: gift.key, to: gift.to, from: gift.from, wish: gift.wish, design: gift.design } : null,
  };
};

module.exports = { ORDER_STATUSES, SHOP_URL, TRACKING_KEY, newTrackingKey, trackingUrl, orderCode, setOrderStatus, setCarrierCode, maskPhone, trackOrder };
