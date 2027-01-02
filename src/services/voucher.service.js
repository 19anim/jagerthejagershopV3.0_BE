const crypto = require("crypto");
const voucherModel = require("../model/voucher.model");
const orderModel = require("../model/order.model");
const statusModel = require("../model/status.model");

const DAY_MS = 86400000;
const VN_OFFSET_MS = 7 * 3600000;
const PHONE_DAYS = 7;

const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });

// The Monday of the current week in Vietnam, as "2027-01-18".
const weekKey = (now = new Date()) => {
  const local = new Date(now.getTime() + VN_OFFSET_MS);
  const sinceMonday = (local.getUTCDay() + 6) % 7;
  return new Date(local.getTime() - sinceMonday * DAY_MS).toISOString().slice(0, 10);
};

const weekStart = (now = new Date()) => new Date(new Date(`${weekKey(now)}T00:00:00Z`).getTime() - VN_OFFSET_MS);

// A voucher earned with a completed order carries the order instead of a week.
const ORDER_PREFIX = "order:";
const orderKey = (orderId) => `${ORDER_PREFIX}${orderId}`;
const isForOrder = ({ week }) => String(week).startsWith(ORDER_PREFIX);

const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L
const newCode = () => `HUOU-${Array.from({ length: 6 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join("")}`;

// What a voucher takes off. `lines` is [{ price, quantity, category, amount }], `amount` being what the line costs after
// combos and quantity prices: a code works on what is really paid. A reason instead of an amount means it does not fit
// this cart.
const discountFor = ({ type, amount, percent, maxDiscount, minOrder, categories }, { lines, shippingFee }) => {
  const sum = (some) => some.reduce((total, line) => total + (line.amount ?? line.price * line.quantity), 0);
  if (sum(lines) < (minOrder || 0)) return { amount: 0, reason: "MIN_ORDER" };
  const only = (categories || []).map(String);
  const fits = lines.filter((line) => only.length === 0 || only.includes(String(line.category)));
  if (fits.length === 0) return { amount: 0, reason: "CATEGORY" };
  if (type === "SHIPPING") {
    // Shipping is for the whole parcel, so everything in it must be allowed.
    return fits.length === lines.length ? { amount: Math.min(amount, Math.max(shippingFee, 0)) } : { amount: 0, reason: "CATEGORY" };
  }
  const off = Math.floor((sum(fits) * percent) / 100);
  return { amount: maxDiscount ? Math.min(off, maxDiscount) : off };
};

const usable = (user, now = new Date()) => ({ user: user._id, usedAt: null, expiresAt: { $gt: now } });

// The voucher behind a typed code, "huou abc234" too. Someone else's code gets the same answer as a wrong one.
const findByCode = async (user, typed) => {
  if (!user) throw fail(401, "Vui lòng đăng nhập bằng tài khoản đã nhận mã này.");
  const letters = String(typed ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^HUOU/, "");
  const voucher = /^[A-Z2-9]{6}$/.test(letters) ? await voucherModel.findOne({ code: `HUOU-${letters}`, user: user._id }).lean() : null;
  if (!voucher) throw fail(404, "Mã không đúng hoặc không thuộc tài khoản này.");
  if (voucher.usedAt) throw fail(409, "Mã này đã được dùng.");
  if (voucher.expiresAt <= new Date()) throw fail(409, "Mã này đã hết hạn.");
  return voucher;
};

const REASONS = {
  MIN_ORDER: "Đơn hàng chưa đủ giá trị tối thiểu để dùng mã này.",
  CATEGORY: "Mã này không áp dụng cho sản phẩm trong giỏ.",
};

// Marks the voucher used and returns { voucher, amount }. Two orders sent at once cannot both get it.
const redeem = async ({ voucherId, user, phoneNumber, lines, shippingFee }) => {
  if (!user) throw fail(401, "Vui lòng đăng nhập để dùng mã giảm giá.");
  if (typeof voucherId !== "string" || !/^[a-f0-9]{24}$/i.test(voucherId)) throw fail(400, "Mã giảm giá không hợp lệ.");
  const voucher = await voucherModel.findOne({ _id: voucherId, ...usable(user) });
  if (!voucher) throw fail(409, "Mã giảm giá đã dùng hoặc hết hạn.");
  const { amount, reason } = discountFor(voucher, { lines, shippingFee });
  if (reason) throw fail(409, REASONS[reason]);
  if (amount <= 0) throw fail(409, "Mã này chưa giảm được gì cho đơn này, bạn hãy để dành."); // a shipping code while the fee is still open
  const phone = Number(phoneNumber);
  if (!Number.isFinite(phone)) throw fail(400, "Số điện thoại không hợp lệ.");
  // This keeps one person with many accounts from using many free vouchers. One earned by buying is free
  // to use at once.
  const cancelled = await statusModel.findOne({ statusName: "CANCELLED" }).lean(); // its code was given back
  const recent = !isForOrder(voucher) && await orderModel.exists({
    ...(cancelled && { status: { $ne: cancelled._id } }),
    phoneNumber: phone,
    voucherCode: { $ne: null },
    createdAt: { $gt: new Date(Date.now() - PHONE_DAYS * DAY_MS) },
  });
  if (recent) throw fail(409, "Số điện thoại này đã dùng mã giảm giá trong 7 ngày qua.");
  const taken = await voucherModel.findOneAndUpdate({ _id: voucher._id, ...usable(user) }, { $set: { usedAt: new Date() } }, { new: true });
  if (!taken) throw fail(409, "Mã giảm giá đã dùng hoặc hết hạn.");
  return { voucher: taken, amount };
};

const release = (voucher) => voucherModel.updateOne({ _id: voucher._id }, { $set: { usedAt: null } });

module.exports = { DAY_MS, fail, weekKey, weekStart, orderKey, isForOrder, newCode, discountFor, findByCode, usable, redeem, release };
