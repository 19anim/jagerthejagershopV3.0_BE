const productsRouter = require("../routes/products.route");
const categoriesRouter = require("../routes/categories.route");
const productsDescriptionRouter = require("../routes/productsDescription.route");
const usersRouter = require("../routes/users.route");
const roleRouter = require("../routes/roles.route");
const orderRouter = require("../routes/orders.route");
const deliveryRouter = require("../routes/delivery.route");
const telegramRouter = require("../routes/telegram.route");
const assetsRouter = require("../routes/assets.route");
const settingsRouter = require("../routes/settings.route");
const gameRouter = require("../routes/game.route");
const overviewRouter = require("../routes/overview.route");
const reviewsRouter = require("../routes/reviews.route");
const offersRouter = require("../routes/offers.route");
const enquiriesRouter = require("../routes/enquiries.route");
const cardsRouter = require("../routes/cards.route");

const route = (app) => {
  app.get("/health", (req, res) => {
    res.status(200).json({ status: "ok" });
  });
  app.use("/api/products", productsRouter);
  app.use("/api/categories", categoriesRouter);
  app.use("/api/productsDescription", productsDescriptionRouter);
  app.use("/api/users", usersRouter);
  app.use("/api/roles", roleRouter);
  app.use("/api/orders", orderRouter);
  app.use("/api/delivery", deliveryRouter);
  app.use("/api/telegram", telegramRouter);
  app.use("/api/assets", assetsRouter);
  app.use("/api/settings", settingsRouter);
  app.use("/api/game", gameRouter);
  app.use("/api/overview", overviewRouter);
  app.use("/api/reviews", reviewsRouter);
  app.use("/api/offers", offersRouter);
  app.use("/api/enquiries", enquiriesRouter);
  app.use("/api/cards", cardsRouter);
  app.use("/", (req, res) => {
    res.send("Index page");
  });
};

module.exports = route;
