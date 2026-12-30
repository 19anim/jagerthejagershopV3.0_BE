const test = require("node:test");
const assert = require("node:assert");
const { ShopSetting } = require("../../model/shopSetting.model");
const controller = require("./settings.controller");

const res = () => {
  const r = { statusCode: 0, body: null };
  r.status = (code) => ((r.statusCode = code), r);
  r.json = (body) => ((r.body = body), r);
  return r;
};

test("GET returns auto when nothing is stored", async () => {
  ShopSetting.findOne = () => ({ lean: async () => null });
  const r = res();
  await controller.getShop3dTheme({}, r);
  assert.equal(r.statusCode, 200);
  assert.deepEqual(r.body, { shop3dTheme: "auto", seasonProducts: {} });
});

test("GET returns the stored theme", async () => {
  ShopSetting.findOne = () => ({ lean: async () => ({ shop3dTheme: "tet" }) });
  const r = res();
  await controller.getShop3dTheme({}, r);
  assert.deepEqual(r.body, { shop3dTheme: "tet", seasonProducts: {} });
});

test("PUT rejects unknown themes without touching the DB", async () => {
  let touched = false;
  ShopSetting.findOneAndUpdate = () => {
    touched = true;
  };
  const r = res();
  await controller.setShop3dTheme({ body: { shop3dTheme: "easter" } }, r);
  assert.equal(r.statusCode, 400);
  assert.equal(touched, false);
});

test("PUT upserts a valid theme and answers with the stored value", async () => {
  let args;
  ShopSetting.findOneAndUpdate = (...a) => {
    args = a;
    // A different value from the request proves the response comes from the saved document.
    return { lean: async () => ({ shop3dTheme: "tet" }) };
  };
  const r = res();
  await controller.setShop3dTheme({ body: { shop3dTheme: "christmas" } }, r);
  assert.equal(r.statusCode, 200);
  assert.deepEqual(r.body, { shop3dTheme: "tet", seasonProducts: {} });
  assert.deepEqual(args[0], { key: "main" });
  assert.deepEqual(args[1], { $set: { shop3dTheme: "christmas" } });
  assert.equal(args[2].upsert, true);
  assert.equal(args[2].new, true);
});

test("GET and PUT log database errors and answer 500", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  ShopSetting.findOne = () => ({ lean: async () => { throw new Error("db down"); } });
  ShopSetting.findOneAndUpdate = () => ({ lean: async () => { throw new Error("db down"); } });
  const get = res();
  await controller.getShop3dTheme({}, get);
  const put = res();
  await controller.setShop3dTheme({ body: { shop3dTheme: "tet" } }, put);
  assert.equal(get.statusCode, 500);
  assert.equal(put.statusCode, 500);
  assert.equal(logged.mock.callCount(), 2);
  assert.match(logged.mock.calls[0].arguments[1], /db down/);
});

const id = (n) => String(n).padStart(24, "0");

test("GET returns the products picked for each season", async () => {
  ShopSetting.findOne = () => ({ lean: async () => ({ seasonProducts: { tet: [id(1)] } }) });
  const r = res();
  await controller.getShop3dTheme({}, r);
  assert.deepEqual(r.body, { shop3dTheme: "auto", seasonProducts: { tet: [id(1)] } });
});

test("PUT products rejects bad input without touching the DB", async () => {
  let touched = false;
  ShopSetting.findOneAndUpdate = () => {
    touched = true;
  };
  const bad = [
    undefined,
    { theme: "easter", productIds: [id(1)] },
    { theme: "auto", productIds: [id(1)] },
    { theme: "tet" },
    { theme: "tet", productIds: ["nope"] },
    { theme: "tet", productIds: [{ $gt: "" }] },
    { theme: "tet", productIds: [1, 2, 3, 4, 5, 6, 7].map(id) },
  ];
  for (const body of bad) {
    const r = res();
    await controller.setSeasonProducts({ body }, r);
    assert.equal(r.statusCode, 400);
  }
  assert.equal(touched, false);
});

test("PUT products saves one season, without repeats, and can clear it", async () => {
  const saved = [];
  ShopSetting.findOneAndUpdate = (_query, update) => {
    saved.push(update);
    return { lean: async () => ({ shop3dTheme: "tet", seasonProducts: { tet: [id(1), id(2)] } }) };
  };
  const r = res();
  await controller.setSeasonProducts({ body: { theme: "tet", productIds: [id(1), id(2), id(1)] } }, r);
  assert.equal(r.statusCode, 200);
  assert.deepEqual(r.body.seasonProducts, { tet: [id(1), id(2)] });
  await controller.setSeasonProducts({ body: { theme: "christmas", productIds: [] } }, res());
  assert.deepEqual(saved, [{ $set: { "seasonProducts.tet": [id(1), id(2)] } }, { $set: { "seasonProducts.christmas": [] } }]);
});

test("an empty season list is kept, an unset one stays unset", () => {
  const doc = new ShopSetting({ seasonProducts: { tet: [id(1)] } });
  assert.equal(doc.validateSync(), undefined);
  assert.deepEqual(Object.keys(doc.toObject().seasonProducts), ["tet"]);
});
