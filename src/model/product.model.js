const mongoose = require("mongoose");

const productSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
    },
    description: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product Descriptions",
    },
    image: {
      type: String,
      default: "", // empty until the shop has a photo; the web shows a stand-in
    },
    imagePublicId: {
      type: String,
      default: "",
    },
    assetId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Assets",
      default: null,
    },
    vol: {
      type: String,
      default: "",
    },
    price: {
      type: String,
      required: true,
    },
    priceInInteger: {
      type: Number,
      required: true,
    },
    category: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Categories",
    },
    isBestSeller: {
      type: Boolean,
      required: true,
    },
    soldAmount: {
      type: Number,
      required: true,
    },
    stock: {
      type: Number,
      required: true,
    },
    slug: {
      type: String,
    },
    isNewProduct: {
      type: Boolean,
    },
    shop3dModel: {
      type: String,
      default: "",
    },
    // The colours a buyer picks from, in the order they are shown. Stock and price are shared by all of them.
    colors: [String],
    // What one bottle costs from this many on. Only the offers page writes it.
    quantityPrices: [{ _id: false, from: Number, price: Number }],
  },
  { timestamps: true }
);

const Product = mongoose.model("Products", productSchema);
module.exports = Product;
