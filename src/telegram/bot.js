const crypto = require("crypto");
const TelegramBot = require("node-telegram-bot-api");
const userModel = require("../model/user.model");
const productModel = require("../model/product.model");
const categoryModel = require("../model/category.model");
const { createOrder } = require("../app/controllers/orders.controller");
const { handleOrderPress, handleCarrierReply } = require("./order-press");
const { handleReviewPress } = require("./review-message");
const { reportMessage } = require("./report-message");
const { getReport } = require("../services/overview.service");

const ADMIN_ROLE = "ADMIN";
const PAGE_SIZE = 6;
const PAYMENT_OPTIONS = [
  { method: "CASH", label: "Cash" },
  { method: "TRANSFER_TECHCOMBANK", label: "Techcombank transfer" },
  { method: "TRANSFER_MOMO", label: "Momo transfer" },
];

const BOT_COMMANDS = [
  { command: "help", description: "Show available commands" },
  { command: "link", description: "Link this chat to your admin account: /link <code>" },
  { command: "neworder", description: "Start creating a new order" },
  { command: "stock", description: "View and edit product stock" },
  { command: "baocao", description: "Doanh số và việc cần làm ngay" },
];

const HELP_TEXT = [
  "Available commands:",
  "/neworder — start creating a new order",
  "/stock — view and edit product stock",
  "/baocao — doanh số và việc cần làm ngay",
  "/link <code> — link this chat to your admin account",
  "/help — show this message",
].join("\n");

let bot = null;
const sessions = new Map();

const getSession = (chatId) => sessions.get(chatId);
const resetSession = (chatId) => sessions.delete(chatId);
const startSession = (chatId) => {
  const session = {
    step: "CHOOSING_CATEGORY",
    categoryId: null,
    page: 0,
    cart: [],
    shippingFee: 0,
    discountType: null,
    discountValue: 0,
  };
  sessions.set(chatId, session);
  return session;
};

const findLinkedAdmin = async (chatId) => {
  const user = await userModel.findOne({ telegramChatId: String(chatId) }).populate("roles");
  if (!user) return null;
  const isAdmin = user.roles?.some((role) => role.role === ADMIN_ROLE);
  return isAdmin ? user : null;
};

const sendCategoryList = async (chatId, session) => {
  const categories = await categoryModel.find().sort({ name: 1 });

  const rows = categories.map((category) => [{ text: category.name, callback_data: `cat:${category._id}` }]);
  rows.push([{ text: "All products", callback_data: "cat:ALL" }]);
  if (session.cart.length > 0) {
    rows.push([{ text: `Done selecting (${session.cart.length} item(s))`, callback_data: "done" }]);
  }
  rows.push([{ text: "Cancel order", callback_data: "cancel" }]);

  await bot.sendMessage(chatId, "Choose a category:", { reply_markup: { inline_keyboard: rows } });
};

const sendProductPage = async (chatId, session) => {
  const filter = session.categoryId ? { category: session.categoryId } : {};
  const totalCount = await productModel.countDocuments(filter);
  const products = await productModel
    .find(filter)
    .sort({ name: 1 })
    .skip(session.page * PAGE_SIZE)
    .limit(PAGE_SIZE);

  const cartQuantityById = new Map(session.cart.map((entry) => [entry.productId, entry.quantity]));

  const rows = products.map((product) => {
    const inCart = cartQuantityById.get(String(product._id));
    const label = `${product.name} — ${product.price} (stock: ${product.stock})${inCart ? ` [in cart: ${inCart}]` : ""}`;
    return [{ text: label, callback_data: `add:${product._id}` }];
  });

  const pageCount = Math.max(Math.ceil(totalCount / PAGE_SIZE), 1);
  const navRow = [];
  if (session.page > 0) navRow.push({ text: "◀ Prev", callback_data: "page:prev" });
  if (session.page < pageCount - 1) navRow.push({ text: "Next ▶", callback_data: "page:next" });
  if (navRow.length) rows.push(navRow);

  rows.push([{ text: "◀ Back to categories", callback_data: "cat:back" }]);
  if (session.cart.length > 0) {
    rows.push([{ text: `Done selecting (${session.cart.length} item(s))`, callback_data: "done" }]);
  }
  rows.push([{ text: "Cancel order", callback_data: "cancel" }]);

  const text = `Select products (page ${session.page + 1}/${pageCount}). Tap a product to add it to the order.`;
  await bot.sendMessage(chatId, text, { reply_markup: { inline_keyboard: rows } });
};

const sendPaymentOptions = async (chatId) => {
  const rows = PAYMENT_OPTIONS.map((option) => [{ text: option.label, callback_data: `pm:${option.method}` }]);
  await bot.sendMessage(chatId, "Choose payment method:", { reply_markup: { inline_keyboard: rows } });
};

const sendDiscountOptions = async (chatId) => {
  const rows = [
    [{ text: "No discount", callback_data: "disc:NONE" }],
    [{ text: "Flat amount", callback_data: "disc:FLAT" }],
    [{ text: "Percent", callback_data: "disc:PERCENT" }],
  ];
  await bot.sendMessage(chatId, "Apply a discount?", { reply_markup: { inline_keyboard: rows } });
};

const sendConfirmSummary = async (chatId, session) => {
  const products = await productModel.find({ _id: { $in: session.cart.map((entry) => entry.productId) } });
  const priceById = new Map(products.map((product) => [String(product._id), product.priceInInteger]));
  const nameById = new Map(products.map((product) => [String(product._id), product.name]));

  let subtotal = 0;
  const lines = session.cart.map((entry) => {
    const lineTotal = (priceById.get(entry.productId) || 0) * entry.quantity;
    subtotal += lineTotal;
    return `${entry.quantity} x ${nameById.get(entry.productId) || entry.productId} = ${lineTotal} VNĐ`;
  });

  let discountAmount = 0;
  if (session.discountType === "FLAT") discountAmount = session.discountValue;
  if (session.discountType === "PERCENT") discountAmount = Math.round((subtotal * session.discountValue) / 100);
  const total = Math.max(subtotal - discountAmount, 0) + session.shippingFee;

  const summary = [
    "Order summary:",
    ...lines,
    `Subtotal: ${subtotal} VNĐ`,
    `Shipping: ${session.shippingFee} VNĐ`,
    session.discountType ? `Discount: -${discountAmount} VNĐ` : null,
    `Total: ${total} VNĐ`,
    `Payment: ${session.paymentMethod}`,
  ]
    .filter(Boolean)
    .join("\n");

  await bot.sendMessage(chatId, summary, {
    reply_markup: {
      inline_keyboard: [
        [
          { text: "Place order", callback_data: "confirm" },
          { text: "Cancel", callback_data: "cancel" },
        ],
      ],
    },
  });
};

const handleNewOrderCommand = async (chatId) => {
  const admin = await findLinkedAdmin(chatId);
  if (!admin) {
    await bot.sendMessage(
      chatId,
      "This Telegram account isn't linked to an admin account yet. Generate a link code from your account page on the website, then send /link <code> here."
    );
    return;
  }
  const session = startSession(chatId);
  session.userName = admin.userName;
  await sendCategoryList(chatId, session);
};

const startStockSession = (chatId) => {
  const session = { mode: "STOCK", step: "STOCK_CHOOSING_CATEGORY", categoryId: null, page: 0, pendingProductId: null };
  sessions.set(chatId, session);
  return session;
};

const sendStockCategoryList = async (chatId) => {
  const categories = await categoryModel.find().sort({ name: 1 });
  const rows = categories.map((category) => [{ text: category.name, callback_data: `stkcat:${category._id}` }]);
  rows.push([{ text: "All products", callback_data: "stkcat:ALL" }]);
  rows.push([{ text: "Cancel", callback_data: "cancel" }]);
  await bot.sendMessage(chatId, "Choose a category to view stock:", { reply_markup: { inline_keyboard: rows } });
};

const sendStockProductPage = async (chatId, session) => {
  const filter = session.categoryId ? { category: session.categoryId } : {};
  const totalCount = await productModel.countDocuments(filter);
  const products = await productModel
    .find(filter)
    .sort({ name: 1 })
    .skip(session.page * PAGE_SIZE)
    .limit(PAGE_SIZE);

  const rows = products.map((product) => [
    { text: `${product.name} — stock: ${product.stock}`, callback_data: `stkview:${product._id}` },
  ]);

  const pageCount = Math.max(Math.ceil(totalCount / PAGE_SIZE), 1);
  const navRow = [];
  if (session.page > 0) navRow.push({ text: "◀ Prev", callback_data: "stkpage:prev" });
  if (session.page < pageCount - 1) navRow.push({ text: "Next ▶", callback_data: "stkpage:next" });
  if (navRow.length) rows.push(navRow);

  rows.push([{ text: "◀ Back to categories", callback_data: "stkcat:back" }]);
  rows.push([{ text: "Cancel", callback_data: "cancel" }]);

  const text = `Product stock (page ${session.page + 1}/${pageCount}). Tap a product to view or edit its stock.`;
  await bot.sendMessage(chatId, text, { reply_markup: { inline_keyboard: rows } });
};

const sendStockProductDetail = async (chatId, session, productId) => {
  const product = await productModel.findById(productId);
  if (!product) {
    await bot.sendMessage(chatId, "Product not found.");
    return;
  }
  session.pendingProductId = String(product._id);
  session.step = "STOCK_VIEWING_PRODUCT";
  await bot.sendMessage(chatId, `${product.name}\nCurrent stock: ${product.stock}`, {
    reply_markup: {
      inline_keyboard: [
        [
          { text: "➖ 1", callback_data: "stkadj:-1" },
          { text: "➕ 1", callback_data: "stkadj:1" },
        ],
        [
          { text: "➖ 5", callback_data: "stkadj:-5" },
          { text: "➕ 5", callback_data: "stkadj:5" },
        ],
        [{ text: "Set exact value", callback_data: "stkset" }],
        [{ text: "◀ Back to list", callback_data: "stkcat:refresh" }],
        [{ text: "Cancel", callback_data: "cancel" }],
      ],
    },
  });
};

const handleStockCommand = async (chatId) => {
  const admin = await findLinkedAdmin(chatId);
  if (!admin) {
    await bot.sendMessage(
      chatId,
      "This Telegram account isn't linked to an admin account yet. Generate a link code from your account page on the website, then send /link <code> here."
    );
    return;
  }
  startStockSession(chatId);
  await sendStockCategoryList(chatId);
};

// Read only, and for the same chats as the two commands above.
const handleReportCommand = async (chatId) => {
  const admin = await findLinkedAdmin(chatId);
  if (!admin) {
    await bot.sendMessage(chatId, "Chat này chưa liên kết với tài khoản quản trị. Bạn lấy mã ở trang Tài khoản trên website rồi gửi /link <mã> vào đây.");
    return;
  }
  try {
    await bot.sendMessage(chatId, reportMessage(await getReport()), { disable_web_page_preview: true });
  } catch (error) {
    console.error("Telegram report failed:", error.message);
    await bot.sendMessage(chatId, "Chưa lấy được số liệu, bạn thử lại sau ít phút.");
  }
};

const handleLinkCommand = async (chatId, code) => {
  if (!code) {
    await bot.sendMessage(chatId, "Usage: /link <code>");
    return;
  }
  const user = await userModel.findOne({
    telegramLinkCode: code,
    telegramLinkCodeExpiresAt: { $gt: new Date() },
  });
  if (!user) {
    await bot.sendMessage(chatId, "That code is invalid or expired. Generate a new one from the website.");
    return;
  }
  user.telegramChatId = String(chatId);
  user.telegramLinkCode = null;
  user.telegramLinkCodeExpiresAt = null;
  await user.save();
  await bot.sendMessage(chatId, `Linked! This chat is now connected to account "${user.userName}".`);
};

const handleMessage = async (msg) => {
  const chatId = msg.chat.id;
  const text = msg.text?.trim();
  if (!text) return;
  if (await handleCarrierReply(bot, msg)) return;

  if (text === "/help" || text === "/start") {
    await bot.sendMessage(chatId, HELP_TEXT);
    return;
  }

  if (text.startsWith("/link")) {
    const [, code] = text.split(/\s+/);
    await handleLinkCommand(chatId, code);
    return;
  }

  if (text === "/neworder") {
    await handleNewOrderCommand(chatId);
    return;
  }

  if (text === "/stock") {
    await handleStockCommand(chatId);
    return;
  }

  // In a group Telegram adds the bot's name: "/baocao@name".
  if (/^\/baocao(@\w+)?$/i.test(text)) {
    await handleReportCommand(chatId);
    return;
  }

  const session = getSession(chatId);
  if (!session) return;

  if (session.step === "AWAITING_STOCK_VALUE") {
    const value = Number.parseInt(text, 10);
    if (!Number.isInteger(value) || value < 0) {
      await bot.sendMessage(chatId, "Please enter a valid whole number (0 or more).");
      return;
    }
    const product = await productModel.findByIdAndUpdate(
      session.pendingProductId,
      { $set: { stock: value } },
      { new: true, runValidators: true }
    );
    if (!product) {
      await bot.sendMessage(chatId, "Product not found.");
      resetSession(chatId);
      return;
    }
    session.step = "STOCK_VIEWING_PRODUCT";
    await bot.sendMessage(chatId, `Stock updated. ${product.name} — current stock: ${product.stock}`);
    await sendStockProductDetail(chatId, session, product._id);
    return;
  }

  if (session.step === "AWAITING_QUANTITY") {
    const quantity = Number.parseInt(text, 10);
    if (!Number.isInteger(quantity) || quantity < 1) {
      await bot.sendMessage(chatId, "Please enter a valid whole number quantity (1 or more).");
      return;
    }
    const existing = session.cart.find((entry) => entry.productId === session.pendingProductId);
    if (existing) {
      existing.quantity += quantity;
    } else {
      session.cart.push({ productId: session.pendingProductId, quantity });
    }
    session.pendingProductId = null;
    session.step = "BROWSING";
    await sendProductPage(chatId, session);
    return;
  }

  if (session.step === "AWAITING_SHIPPING_FEE") {
    const shippingFee = Number.parseInt(text, 10);
    if (!Number.isInteger(shippingFee) || shippingFee < 0) {
      await bot.sendMessage(chatId, "Please enter a valid shipping fee (0 or more).");
      return;
    }
    session.shippingFee = shippingFee;
    session.step = "AWAITING_PAYMENT_METHOD";
    await sendPaymentOptions(chatId);
    return;
  }

  if (session.step === "AWAITING_DISCOUNT_VALUE") {
    const value = Number.parseInt(text, 10);
    if (!Number.isInteger(value) || value < 0) {
      await bot.sendMessage(chatId, "Please enter a valid discount value (0 or more).");
      return;
    }
    session.discountValue = value;
    session.step = "CONFIRMING";
    await sendConfirmSummary(chatId, session);
    return;
  }
};

const handleCallbackQuery = async (query) => {
  if (await handleOrderPress(bot, query)) return;
  if (await handleReviewPress(bot, query)) return;
  const chatId = query.message.chat.id;
  const session = getSession(chatId);
  const data = query.data;
  await bot.answerCallbackQuery(query.id).catch(() => {});

  if (data === "cancel") {
    const isStockSession = session?.mode === "STOCK";
    resetSession(chatId);
    await bot.sendMessage(chatId, isStockSession ? "Stock lookup cancelled." : "Order cancelled.");
    return;
  }

  if (!session) return;

  if (data.startsWith("stkcat:")) {
    const categoryId = data.slice(7);
    if (categoryId === "back") {
      session.step = "STOCK_CHOOSING_CATEGORY";
      session.categoryId = null;
      session.page = 0;
      await sendStockCategoryList(chatId);
    } else if (categoryId === "refresh") {
      session.step = "STOCK_BROWSING";
      await sendStockProductPage(chatId, session);
    } else {
      session.categoryId = categoryId === "ALL" ? null : categoryId;
      session.page = 0;
      session.step = "STOCK_BROWSING";
      await sendStockProductPage(chatId, session);
    }
    return;
  }

  if (data === "stkpage:prev") {
    session.page = Math.max(session.page - 1, 0);
    await sendStockProductPage(chatId, session);
    return;
  }

  if (data === "stkpage:next") {
    session.page += 1;
    await sendStockProductPage(chatId, session);
    return;
  }

  if (data.startsWith("stkview:")) {
    await sendStockProductDetail(chatId, session, data.slice(8));
    return;
  }

  if (data.startsWith("stkadj:")) {
    const delta = Number.parseInt(data.slice(7), 10);
    const product = await productModel.findOneAndUpdate(
      { _id: session.pendingProductId, stock: { $gte: Math.max(-delta, 0) } },
      { $inc: { stock: delta } },
      { new: true, runValidators: true }
    );
    if (!product) {
      await bot.sendMessage(chatId, "Cannot reduce stock below 0.");
      return;
    }
    await sendStockProductDetail(chatId, session, product._id);
    return;
  }

  if (data === "stkset") {
    session.step = "AWAITING_STOCK_VALUE";
    await bot.sendMessage(chatId, "Enter the exact stock quantity:");
    return;
  }

  if (data.startsWith("cat:")) {
    const categoryId = data.slice(4);
    if (categoryId === "back") {
      session.step = "CHOOSING_CATEGORY";
      session.categoryId = null;
      await sendCategoryList(chatId, session);
    } else {
      session.categoryId = categoryId === "ALL" ? null : categoryId;
      session.page = 0;
      session.step = "BROWSING";
      await sendProductPage(chatId, session);
    }
    return;
  }

  if (data.startsWith("add:")) {
    session.pendingProductId = data.slice(4);
    session.step = "AWAITING_QUANTITY";
    await bot.sendMessage(chatId, "Enter quantity for this product:");
    return;
  }

  if (data === "page:prev") {
    session.page = Math.max(session.page - 1, 0);
    await sendProductPage(chatId, session);
    return;
  }

  if (data === "page:next") {
    session.page += 1;
    await sendProductPage(chatId, session);
    return;
  }

  if (data === "done") {
    if (session.cart.length === 0) {
      await bot.sendMessage(chatId, "Add at least one product before continuing.");
      return;
    }
    session.step = "AWAITING_SHIPPING_FEE";
    await bot.sendMessage(chatId, "Enter shipping fee (VNĐ, 0 if none):");
    return;
  }

  if (data.startsWith("pm:")) {
    session.paymentMethod = data.slice(3);
    session.step = "AWAITING_DISCOUNT_TYPE";
    await sendDiscountOptions(chatId);
    return;
  }

  if (data.startsWith("disc:")) {
    const type = data.slice(5);
    if (type === "NONE") {
      session.discountType = null;
      session.discountValue = 0;
      session.step = "CONFIRMING";
      await sendConfirmSummary(chatId, session);
    } else {
      session.discountType = type;
      session.step = "AWAITING_DISCOUNT_VALUE";
      await bot.sendMessage(chatId, type === "FLAT" ? "Enter flat discount amount (VNĐ):" : "Enter discount percent:");
    }
    return;
  }

  if (data === "confirm") {
    const admin = await findLinkedAdmin(chatId);
    if (!admin) {
      resetSession(chatId);
      await bot.sendMessage(chatId, "This account is no longer linked to an admin. Order not placed.");
      return;
    }
    try {
      const savedOrder = await createOrder({
        userName: admin.userName,
        isGuess: false,
        receipentName: admin.receipentName || admin.userName,
        phoneNumber: admin.phoneNumber || "",
        address: admin.address || "",
        ward: admin.ward || "",
        district: admin.district || "",
        city: admin.city || "",
        items: session.cart.map((entry) => ({ _id: entry.productId, quantity: entry.quantity })),
        paymentMethod: session.paymentMethod,
        shippingFee: session.shippingFee,
        discountType: session.discountType,
        discountValue: session.discountValue,
        source: "TELEGRAM",
      });
      resetSession(chatId);
      await bot.sendMessage(chatId, `Order placed! Order ID: ${savedOrder._id}`);
    } catch (error) {
      await bot.sendMessage(chatId, `Failed to place order: ${error.message}`);
    }
    return;
  }
};

// Telegram sends this back with every update, so nobody else can post updates in its name. It is only asked for once
// Telegram has taken it: otherwise a failed call at the start would silence the bot.
let isSecretSet = false;
const webhookSecret = () => crypto.createHash("sha256").update(`${process.env.TELEGRAM_BOT_TOKEN}:webhook`).digest("hex");
const isFromTelegram = (secret) => !isSecretSet || secret === webhookSecret();

const init = () => {
  if (bot || !process.env.TELEGRAM_BOT_TOKEN) return;
  bot = new TelegramBot(process.env.TELEGRAM_BOT_TOKEN);
  bot.on("message", (msg) => {
    handleMessage(msg).catch((error) => console.error("Telegram message handling failed:", error.message));
  });
  bot.on("callback_query", (query) => {
    handleCallbackQuery(query).catch((error) => console.error("Telegram callback handling failed:", error.message));
  });

  bot.setMyCommands(BOT_COMMANDS).catch((error) => {
    console.error("Failed to set Telegram bot commands:", error.message);
  });

  // Render tells each service its own address, so there the bot works without the extra setting.
  const { TELEGRAM_WEBHOOK_URL, RENDER_EXTERNAL_URL } = process.env;
  const webhookUrl = TELEGRAM_WEBHOOK_URL || (RENDER_EXTERNAL_URL && `${RENDER_EXTERNAL_URL}/api/telegram/webhook`);
  if (webhookUrl) {
    bot
      .setWebHook(webhookUrl, { secret_token: webhookSecret() })
      .then(() => { isSecretSet = true; })
      .catch((error) => console.error("Failed to set Telegram webhook:", error.message));
  }
};

const handleUpdate = async (update) => {
  if (!bot) return;
  bot.processUpdate(update);
};

module.exports = { init, handleUpdate, isFromTelegram };
