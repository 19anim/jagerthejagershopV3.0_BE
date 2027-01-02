const TelegramBot = require("node-telegram-bot-api");
const userModel = require("../../model/user.model");
const orderModel = require("../../model/order.model");
const statusModel = require("../../model/status.model");
const productModel = require("../../model/product.model");
const { estimateDelivery, readQuote, checkSlowOpen } = require("../../services/delivery.service");
const { readDeliveryDay } = require("../../services/schedule.service");
const voucherService = require("../../services/voucher.service");
const { priceLines } = require("../../services/offer.service");
const { share } = require("../../services/offer.rules");
const { newTrackingKey, setOrderStatus, setCarrierCode, trackOrder } = require("../../services/orderStatus.service");
const { readGift, showCard } = require("../../services/gift.service");
const { PAY_LATER, orderMessage, orderButtons } = require("../../telegram/order-message");
const DEFAULT_ORDER_STATUS = "CREATED";
const ADMIN_ROLE = "ADMIN";

const isAdmin = (user) => user?.roles?.some((role) => role.role === ADMIN_ROLE);

const normalizeInventoryItems = (items) => {
  const quantitiesByProduct = new Map();

  items.forEach((item) => {
    const quantity = Number(item.quantity);
    if (!item._id || !Number.isInteger(quantity) || quantity < 1) {
      const error = new Error("Sản phẩm hoặc số lượng không hợp lệ.");
      error.statusCode = 400;
      throw error;
    }
    quantitiesByProduct.set(item._id, (quantitiesByProduct.get(item._id) || 0) + quantity);
  });

  return Array.from(quantitiesByProduct, ([item, quantity]) => ({ item, quantity }));
};

const releaseInventory = async (reservedItems) => {
  if (reservedItems.length === 0) return;
  await productModel.bulkWrite(
    reservedItems.map(({ item, quantity }) => ({
      updateOne: {
        filter: { _id: item },
        update: { $inc: { stock: quantity, soldAmount: -quantity } },
      },
    }))
  );
};

const reserveInventory = async (items) => {
  const reservedItems = [];

  try {
    for (const { item, quantity } of items) {
      const result = await productModel.updateOne(
        { _id: item, stock: { $gte: quantity } },
        { $inc: { stock: -quantity, soldAmount: quantity } }
      );
      if (result.modifiedCount !== 1) {
        const error = new Error("Một sản phẩm đã hết hàng hoặc không đủ số lượng.");
        error.statusCode = 400;
        throw error;
      }
      reservedItems.push({ item, quantity });
    }
  } catch (error) {
    await releaseInventory(reservedItems);
    throw error;
  }

  return reservedItems;
};

// Names and prices always come from the database, never from the request.
const loadLines = async (listItem) => {
  const products = await productModel.find({ _id: { $in: listItem.map(({ item }) => item) } });
  const byId = new Map(products.map((product) => [String(product._id), product]));
  return listItem.map(({ item, quantity }) => {
    const product = byId.get(String(item));
    if (!product) {
      const error = new Error("Sản phẩm không tồn tại.");
      error.statusCode = 400;
      throw error;
    }
    return { item, quantity, name: product.name, price: product.priceInInteger, quantityPrices: product.quantityPrices, category: product.category, colors: product.colors };
  });
};

// Prices and stock count a product as one, whatever its colours. For the order and the shop it is one line per colour.
// A buyer has to choose; an order the shop makes in Telegram may leave it open.
const splitByColor = (lines, items, mustChoose) =>
  lines.flatMap((line) => {
    const { colors, ...rest } = line;
    if (!colors?.length) return [rest];
    const quantities = new Map();
    for (const { quantity, color } of items.filter(({ _id }) => String(_id) === String(line.item))) {
      const chosen = colors.includes(color) ? color : null;
      if (!chosen && mustChoose) {
        const error = new Error(`Vui lòng chọn màu cho ${line.name}.`);
        error.statusCode = 400;
        throw error;
      }
      quantities.set(chosen, (quantities.get(chosen) || 0) + Number(quantity));
    }
    const amounts = share(line.amount, [...quantities.values()]);
    return [...quantities].map(([color, quantity], i) => ({ ...rest, quantity, color, needsColor: !color, amount: amounts[i] }));
  });

// `goods` is what the goods cost after combos and quantity prices.
const computeTotal = (goods, shippingFee, discountType, discountValue) => {
  let discountAmount = 0;
  if (discountType === "FLAT") discountAmount = discountValue;
  if (discountType === "PERCENT") discountAmount = Math.round((goods * discountValue) / 100);

  return Math.max(goods - discountAmount, 0) + (shippingFee || 0);
};

// "560.000" and "560,000" are both 560000.
const digits = (value) => Number(String(value).replace(/\D/g, ""));

// Shared order-creation flow used by both the website checkout and the Telegram bot.
// The total is always computed here, from product prices, the shop's offers, shippingFee and discount. `expectedTotal` is
// what the buyer saw: when it differs, the order is refused instead of charging something else.
const createOrder = async ({
  userName,
  isGuess,
  receipentName,
  phoneNumber,
  address,
  ward,
  district,
  city,
  items,
  expectedTotal,
  paymentMethod,
  shippingFee = 0,
  shippingPending = false,
  shippingMethod = null,
  shippingGrams = null,
  discountType = null,
  discountValue = 0,
  voucherId = null,
  user = null,
  gift = null,
  deliveryDay = null,
  source = "WEB",
}) => {
  let reservedItems = [];
  let redeemed = null;
  try {
    const userDocument = await userModel.findOne({ userName });
    const defaultStatusDocument = await statusModel.findOne({ statusName: DEFAULT_ORDER_STATUS });

    const listItem = normalizeInventoryItems(items);
    const { lines, offers, subtotal, discount: offerDiscount, total: goods } = await priceLines(await loadLines(listItem));
    const colorLines = splitByColor(lines, items, source === "WEB");
    if (voucherId) redeemed = await voucherService.redeem({ voucherId, user, phoneNumber, lines, shippingFee });
    const voucherCode = redeemed?.voucher.code || null;
    const voucherDiscount = redeemed?.amount || 0;
    const amount = Math.max(computeTotal(goods, shippingFee, discountType, discountValue) - voucherDiscount, 0);
    if (expectedTotal !== undefined && expectedTotal !== null && digits(expectedTotal) !== amount) {
      const error = new Error("Giá vừa thay đổi. Vui lòng tải lại trang và kiểm tra giỏ hàng.");
      error.statusCode = 409;
      throw error;
    }
    const total = source === "WEB" ? amount.toLocaleString("vi-VN") : String(amount);

    const newOrder = new orderModel({
      receipentName,
      phoneNumber,
      address,
      ward,
      district,
      city,
      items: colorLines.map(({ item, quantity, price, amount: paid, color }) => ({ item, quantity, price, amount: paid, color: color || undefined })),
      subtotal,
      offerDiscount,
      offers,
      total,
      userName,
      isGuess,
      paymentMethod,
      shippingFee,
      shippingPending,
      shippingMethod,
      shippingGrams,
      discountType,
      discountValue,
      voucherCode,
      voucherDiscount,
      source,
      status: defaultStatusDocument._id,
      trackingKey: newTrackingKey(),
      gift: gift || undefined,
      deliveryDay: deliveryDay || undefined,
    });

    reservedItems = await reserveInventory(listItem);
    const savedOrder = await newOrder.save();
    reservedItems = [];
    redeemed = null;
    if (userDocument) {
      await userDocument.updateOne({ $push: { orders: savedOrder._id } });
    }
    if (process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID_1) {
      const bot = new TelegramBot(process.env.TELEGRAM_BOT_TOKEN);
      const options = { reply_markup: orderButtons(savedOrder, DEFAULT_ORDER_STATUS), disable_web_page_preview: true };
      // The phone number as it was typed: the saved one is a number without its first 0.
      bot.sendMessage(process.env.TELEGRAM_CHAT_ID_1, orderMessage({ ...savedOrder.toObject(), phoneNumber }, colorLines), options).catch((error) => {
        console.error("Telegram order notification failed:", error.message);
      });
    }
    return savedOrder;
  } catch (error) {
    await releaseInventory(reservedItems);
    if (redeemed) await voucherService.release(redeemed.voucher);
    throw error;
  }
};

const orderController = {
  getOrderByUserName: async (req, res) => {
    try {
      const { userName } = req.params;
      if (req.user.userName !== userName && !isAdmin(req.user)) {
        return res.status(403).json({ errorMessage: "Bạn không có quyền xem đơn hàng này." });
      }
      const user = await userModel.findOne({ userName: userName }).populate({
        path: "orders",
        populate: {
          path: "status",
        },
      });
      res.status(200).json(user.orders);
    } catch (error) {
      res.status(500).json(error);
    }
  },
  getOrderByOrderId: async (req, res) => {
    try {
      const { orderId } = req.params;
      const order = await orderModel
        .findById(orderId)
        .populate({
          path: "items.item",
          populate: {
            path: "category",
          },
        })
        .populate("status");
      if (!order) return res.status(404).json({ errorMessage: "Không tìm thấy đơn hàng." });
      if (order.userName !== req.user.userName && !isAdmin(req.user)) {
        return res.status(403).json({ errorMessage: "Bạn không có quyền xem đơn hàng này." });
      }
      res.status(200).json(order);
    } catch (error) {
      res.status(500).json(error);
    }
  },
  getAllOrdersByAdmin: async (req, res) => {
    try {
      // define if this user is admin
      const orders = await orderModel.find().populate("status").sort({ createdAt: -1 });
      return res.status(200).json(orders);
    } catch (error) {
      return res.status(500).json(error);
    }
  },
  updateOrderStatusByAdmin: async (req, res) => {
    try {
      const { orderId } = req.params;
      const { statusName, carrierCode } = req.body;
      if (carrierCode) await setCarrierCode(orderId, carrierCode);
      return res.status(200).json(await setOrderStatus(orderId, statusName));
    } catch (error) {
      return res.status(error.statusCode || 500).json({ errorMessage: error.message });
    }
  },
  // The buyer's private link: no sign-in, only what the link may show.
  trackOrder: async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      return res.status(200).json(await trackOrder(req.params.key));
    } catch (error) {
      if (!error.statusCode) console.error("Tracking an order failed:", error.message);
      return res.status(error.statusCode || 500).json({ errorMessage: error.statusCode ? error.message : "Không tải được đơn hàng." });
    }
  },
  // The card of a gift, for whoever has its link.
  getCard: async (req, res) => {
    res.set({ "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" });
    try {
      return res.status(200).json(await showCard(req.params.key));
    } catch (error) {
      if (!error.statusCode) console.error("Showing a card failed:", error.message);
      return res.status(error.statusCode || 500).json({ errorMessage: error.statusCode ? error.message : "Không tải được tấm thiệp." });
    }
  },
  placeOrderAndSendMessage: async (req, res) => {
    try {
      // Get data from request body
      const { order } = req.body;
      const { userInfor, items, total, paymentMethod = PAY_LATER, deliveryQuote, voucherId } = order;
      const userName = req.user?.userName || "Guess";
      if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ errorMessage: "Giỏ hàng đang trống." });
      }
      const { receipentName, address, ward, district, city } = userInfor || {};
      const phoneNumber = String(userInfor?.phoneNumber ?? "").replace(/[\s.-]/g, "");
      if (!receipentName || !address || !ward || !/^\+?\d{9,12}$/.test(phoneNumber)) {
        return res.status(400).json({ errorMessage: "Vui lòng nhập tên, số điện thoại và địa chỉ nhận hàng." });
      }
      const gift = readGift(order.gift);
      const { by, fee, grams } = deliveryQuote ? readQuote(deliveryQuote, userInfor, items) : await estimateDelivery(userInfor, items);
      await checkSlowOpen(by);
      const deliveryDay = await readDeliveryDay(order.deliveryDay, by);

      const savedOrder = await createOrder({
        userName,
        isGuess: !req.user,
        receipentName,
        phoneNumber,
        address,
        ward,
        district,
        city,
        items,
        expectedTotal: total,
        paymentMethod,
        shippingFee: fee ?? 0,
        shippingPending: fee === null,
        shippingMethod: by,
        shippingGrams: grams,
        voucherId,
        user: req.user,
        gift,
        deliveryDay,
        source: "WEB",
      });
      res.status(200).json(savedOrder);
    } catch (error) {
      res.status(error.statusCode || 500).json({ errorMessage: error.message });
    }
  },
};

module.exports = orderController;
module.exports.createOrder = createOrder;
module.exports.normalizeInventoryItems = normalizeInventoryItems;
module.exports.loadLines = loadLines;
module.exports.computeTotal = computeTotal;
