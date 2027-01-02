const mongoose = require("mongoose");

// The Tết card that goes with a gift, see gift.service. `key` opens the card and nothing else.
const GiftSchema = new mongoose.Schema(
  {
    key: { type: String, unique: true, sparse: true },
    to: String,
    from: String,
    wish: String,
    design: String,
    // The giver's own number, when the phone number of the order is the receiver's.
    phone: String,
  },
  { _id: false }
);

// The day and the part of it a buyer chose, with the hours as they were shown then. See schedule.service.
const DeliveryDaySchema = new mongoose.Schema({ day: String, part: String, from: Number, until: Number }, { _id: false });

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
        // What one of them cost at the time. Older orders do not have it.
        price: Number,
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
    // Only there when the order was bought as a gift.
    gift: { type: GiftSchema, default: undefined },
    // Only there when the buyer chose a day; without it the order goes out as soon as possible.
    deliveryDay: { type: DeliveryDaySchema, default: undefined },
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
