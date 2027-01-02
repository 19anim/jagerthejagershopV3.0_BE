const express = require("express");
const router = express.Router();
const overviewController = require("../app/controllers/overview.controller");
const requireAdmin = require("../middlewares/requireAdmin.middleware");

router.get("/", requireAdmin, overviewController.getOverview);

module.exports = router;
