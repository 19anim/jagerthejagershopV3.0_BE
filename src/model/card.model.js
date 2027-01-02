const mongoose = require("mongoose");

// A Tết card that somebody made without an order. MongoDB throws it away by itself after `expiresAt`.
const cardSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true },
    to: { type: String, required: true },
    from: { type: String, required: true },
    wish: { type: String, required: true },
    design: { type: String, required: true },
    // HIDDEN: nobody can open it. KEPT: the shop has read it after a report and found nothing wrong.
    status: { type: String, enum: ["LIVE", "HIDDEN", "KEPT"], default: "LIVE" },
    reports: { type: Number, default: 0 },
    reporters: { type: [String], default: [] }, // one person counts once; not the address itself
    reportedAt: { type: Date },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);
cardSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
cardSchema.index({ reportedAt: -1 }, { sparse: true });

module.exports = mongoose.model("Cards", cardSchema);
