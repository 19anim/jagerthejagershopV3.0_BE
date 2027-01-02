const express = require("express");
const router = express.Router();
const gameController = require("../app/controllers/game.controller");
const authenticateSession = require("../middlewares/authenticateSession.middleware");
const optionalSession = require("../middlewares/optionalSession.middleware");
const requireAdmin = require("../middlewares/requireAdmin.middleware");

router.get("/config", gameController.getConfig);
router.get("/config/admin", requireAdmin, gameController.getAdminConfig);
router.put("/config", requireAdmin, gameController.setConfig);
router.post("/start", gameController.start);
router.post("/finish", gameController.finish);
router.post("/challenges", gameController.challenge);
router.get("/challenges/:key", gameController.getChallenge);
router.post("/claim", authenticateSession, gameController.claim);
router.get("/board", optionalSession, gameController.board);
router.post("/board", authenticateSession, gameController.saveScore);
router.get("/vouchers", authenticateSession, gameController.myVouchers);
router.post("/vouchers/code", optionalSession, gameController.byCode);
router.post("/vouchers/cart", authenticateSession, gameController.forCart);

module.exports = router;
