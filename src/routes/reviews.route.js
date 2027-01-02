const express = require("express");
const router = express.Router();
const reviewsController = require("../app/controllers/reviews.controller");
const authenticateSession = require("../middlewares/authenticateSession.middleware");
const requireAdmin = require("../middlewares/requireAdmin.middleware");

router.get("/product/:productId", reviewsController.ofProduct);
router.get("/order/:key", reviewsController.ofLink);
router.put("/order/:key/:productId", reviewsController.saveByLink);
router.get("/mine/:orderId", authenticateSession, reviewsController.ofMine);
router.put("/mine/:orderId/:productId", authenticateSession, reviewsController.saveMine);
router.get("/admin", requireAdmin, reviewsController.list);
router.put("/admin/:id", requireAdmin, reviewsController.moderate);
router.put("/admin/:id/reply", requireAdmin, reviewsController.reply);

module.exports = router;
