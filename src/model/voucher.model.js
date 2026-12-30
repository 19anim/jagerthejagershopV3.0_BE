const mongoose = require("mongoose");

// One discount won in the mini game. The reward is copied from the settings at the time of the win,
// so a later change by the admin does not touch vouchers already given.
const voucherSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: "Users", required: true },
    week: { type: String, required: true },
    runId: { type: String, required: true, unique: true },
    score: { type: Number, required: true },
    type: { type: String, enum: ["SHIPPING", "BILL"], required: true },
    amount: { type: Number, default: 0 },
    percent: { type: Number, default: 0 },
    maxDiscount: { type: Number, default: 0 },
    minOrder: { type: Number, default: 0 },
    categories: [{ type: mongoose.Schema.Types.ObjectId, ref: "Categories" }],
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null },
  },
  { timestamps: true }
);
voucherSchema.index({ user: 1, week: 1 }, { unique: true }); // one a week for each account
voucherSchema.index({ week: 1 });

module.exports = mongoose.model("Vouchers", voucherSchema);
