const express = require("express");
const router = express.Router();
const offersController = require("../app/controllers/offers.controller");

router.post("/bulk", offersController.bulkEnquiry);

module.exports = router;
