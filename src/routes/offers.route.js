const express = require("express");
const router = express.Router();
const offersController = require("../app/controllers/offers.controller");
const requireAdmin = require("../middlewares/requireAdmin.middleware");

router.get("/", offersController.live);
router.post("/price", offersController.price);
router.get("/admin/combos", requireAdmin, offersController.combos);
router.post("/admin/combos", requireAdmin, offersController.createCombo);
router.put("/admin/combos/:id", requireAdmin, offersController.updateCombo);
router.delete("/admin/combos/:id", requireAdmin, offersController.deleteCombo);
router.put("/admin/quantity-prices/:productId", requireAdmin, offersController.saveQuantityPrices);

module.exports = router;
