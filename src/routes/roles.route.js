const express = require("express");
const router = express.Router();
const roleController = require("../app/controllers/roles.controller");
const requireAdmin = require("../middlewares/requireAdmin.middleware");

router.post("/addNewRole", requireAdmin, roleController.addNewRole);
router.get("/getAllRoles", requireAdmin, roleController.getAllRoles);

module.exports = router;
