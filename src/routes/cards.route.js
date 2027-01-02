const express = require("express");
const router = express.Router();
const cardsController = require("../app/controllers/cards.controller");
const requireAdmin = require("../middlewares/requireAdmin.middleware");

router.get("/admin", requireAdmin, cardsController.list);
router.get("/admin/:key", requireAdmin, cardsController.find);
router.put("/admin/:key", requireAdmin, cardsController.moderate);
router.post("/", cardsController.create);
router.get("/:key", cardsController.open);
router.post("/:key/report", cardsController.report);

module.exports = router;
