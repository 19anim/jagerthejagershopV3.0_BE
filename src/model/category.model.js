const mongoose = require("mongoose");

const CategorySchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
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
  products: [
    {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Products",
    },
  ],
  slug: {
    type: String,
  },
});

const Category = mongoose.model("Categories", CategorySchema);
module.exports = Category;
