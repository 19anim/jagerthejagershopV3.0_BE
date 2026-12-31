const express = require("express");
const requireAdmin = require("../middlewares/requireAdmin.middleware");
const deliveryController = require("../app/controllers/delivery.controller");

const router = express.Router();

router.get("/config", deliveryController.config);
router.put("/config", requireAdmin, deliveryController.saveConfig);
router.post("/estimate", deliveryController.estimate);

module.exports = router;
