const express = require("express");
const requireAdmin = require("../middlewares/requireAdmin.middleware");
const deliveryController = require("../app/controllers/delivery.controller");

const router = express.Router();

router.get("/config", deliveryController.config);
router.put("/config", requireAdmin, deliveryController.saveConfig);
router.get("/schedule", deliveryController.schedule);
router.get("/schedule/settings", requireAdmin, deliveryController.scheduleSettings);
router.put("/schedule/settings", requireAdmin, deliveryController.saveSchedule);
router.post("/estimate", deliveryController.estimate);

module.exports = router;
