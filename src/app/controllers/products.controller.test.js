const test = require("node:test");
const assert = require("node:assert/strict");
const productModel = require("../../model/product.model");
const categoryModel = require("../../model/category.model");
const products = require("./products.controller");
const categories = require("./categories.controller");

// Validates like the real collection, then hands the document back instead of storing it.
const saveWithoutDatabase = async function () {
  await this.validate();
  return this;
};
productModel.prototype.save = saveWithoutDatabase;
categoryModel.prototype.save = saveWithoutDatabase;

const call = async (handler, body) => {
  const answer = {};
  const res = { status: (code) => ((answer.status = code), res), json: (data) => ((answer.data = data), res) };
  await handler({ body }, res);
  return answer;
};
const GLASS = { name: "Ly shot trắng 20ml", vol: "20ml", price: "100.000 VNĐ", priceInInteger: "100000", stock: "5", soldAmount: "0", isBestSeller: "false" };

test("a product can be added before it has a photo", async () => {
  const { status, data } = await call(products.addAProduct, GLASS);
  assert.equal(status, 200);
  assert.equal(data.image, "");
  assert.equal(data.slug, "ly-shot-trang-20ml");
  assert.equal(data.priceInInteger, 100000);
});

test("colours come from the form as one text, and an empty one takes them away", async () => {
  const colors = async (value) => [...(await call(products.addAProduct, { ...GLASS, colors: value })).data.colors];
  assert.deepEqual(await colors(" đen, bạc,,Đen ,  vàng   đồng"), ["đen", "bạc", "vàng đồng"]);
  assert.deepEqual(await colors(""), []);
  assert.deepEqual([...(await call(products.addAProduct, GLASS)).data.colors], []);
  assert.equal((await call(products.addAProduct, { ...GLASS, colors: "x".repeat(31) })).status, 400);
});

test("a product still needs a price", async () => {
  const { priceInInteger, ...noPrice } = GLASS;
  assert.equal((await call(products.addAProduct, noPrice)).status, 500);
});

test("a category can be added before it has a photo", async () => {
  const { status, data } = await call(categories.addACategory, { name: "Lưu niệm" });
  assert.equal(status, 200);
  assert.equal(data.image, "");
  assert.equal(data.slug, "luu-niem");
});
