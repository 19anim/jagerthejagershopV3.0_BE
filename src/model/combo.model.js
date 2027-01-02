const mongoose = require("mongoose");

// Bottles sold together for one price. Nothing is copied from the products, so a combo always shows their names, photos
// and stock of today. Days are days in Vietnam, "2027-01-18", both included; null means no limit.
const comboSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    items: [{ _id: false, product: { type: mongoose.Schema.Types.ObjectId, ref: "Products", required: true }, quantity: { type: Number, required: true } }],
    price: { type: Number, required: true },
    startDay: { type: String, default: null },
    endDay: { type: String, default: null },
    enabled: { type: Boolean, default: false },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Combos", comboSchema);
