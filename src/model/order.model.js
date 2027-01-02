const mongoose = require("mongoose");

const OrderSchema = new mongoose.Schema(
  {
    receipentName: {
      type: String,
    },
    phoneNumber: {
      type: Number,
    },
    address: {
      type: String,
    },
    ward: {
      type: String,
    },
    district: {
      type: String,
    },
    city: {
      type: String,
    },
    items: [
      {
        item: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Products",
        },
        quantity: Number,
      },
    ],
    total: {
      type: String,
    },
    paymentMethod: {
      type: String,
    },
    userName: {
      type: String,
    },
    isGuess: {
      type: Boolean,
    },
    status: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Statuses",
      },
    ],
    shippingFee: {
      type: Number,
      default: 0,
    },
    // Too far for the fee table: the shop still has to tell the buyer the fee, and `total` is without it.
    shippingPending: {
      type: Boolean,
      default: false,
    },
    // Who the fee was computed for, and the estimated weight when it counts.
    shippingMethod: {
      type: String,
      enum: ["GRAB", "GRAB_4H", "GHN", null],
      default: null,
    },
    shippingGrams: {
      type: Number,
      default: null,
    },
    discountType: {
      type: String,
      enum: ["FLAT", "PERCENT"],
      default: null,
    },
    discountValue: {
      type: Number,
      default: 0,
    },
    voucherCode: {
      type: String,
      default: null,
    },
    voucherDiscount: {
      type: Number,
      default: 0,
    },
    // The key of the buyer's private link. Orders from before the link have none.
    trackingKey: { type: String, unique: true, sparse: true },
    // The parcel number at GHN.
    carrierCode: { type: String, default: null },
    // When the order reached each status after CREATED.
    history: [{ _id: false, status: String, at: Date }],
    source: {
      type: String,
      enum: ["WEB", "TELEGRAM"],
      default: "WEB",
    },
  },
  { timestamps: true }
);

// The overview looks up orders by day, and those still open.
OrderSchema.index({ createdAt: 1 });
OrderSchema.index({ status: 1 });

const Order = mongoose.model("Orders", OrderSchema);
module.exports = Order;
