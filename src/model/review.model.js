const mongoose = require("mongoose");

// What a buyer says about one product of one delivered order, see review.service. Only APPROVED ones are public.
const reviewSchema = new mongoose.Schema(
  {
    order: { type: mongoose.Schema.Types.ObjectId, ref: "Orders", required: true },
    product: { type: mongoose.Schema.Types.ObjectId, ref: "Products", required: true },
    stars: { type: Number, required: true, min: 1, max: 5 },
    name: { type: String, required: true }, // a nickname the buyer chose, never the name on the order
    text: { type: String, default: "" },
    status: { type: String, enum: ["PENDING", "APPROVED", "HIDDEN"], default: "PENDING" },
    hideReason: { type: String, default: null },
    reply: { type: String, default: "" }, // the shop's public answer
    // Goes up with every change by the buyer, so that nobody approves words they have not read.
    version: { type: Number, default: 1 },
    writtenAt: { type: Date, required: true },
  },
  { timestamps: true }
);
reviewSchema.index({ order: 1, product: 1 }, { unique: true }); // one review for each product of an order
reviewSchema.index({ product: 1, status: 1, writtenAt: -1 });
reviewSchema.index({ status: 1, writtenAt: 1 });

module.exports = mongoose.model("Reviews", reviewSchema);
