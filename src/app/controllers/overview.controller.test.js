const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
process.env.ACCESS_TOKEN_SECRET = "test-secret";
process.env.ACCESS_TOKEN_LIFE = "1h";
delete process.env.TELEGRAM_BOT_TOKEN;
const express = require("express");
const cookieParser = require("cookie-parser");
const userModel = require("../../model/user.model");
const orderModel = require("../../model/order.model");
const statusModel = require("../../model/status.model");
const productModel = require("../../model/product.model");
const voucherModel = require("../../model/voucher.model");
const gameScoreModel = require("../../model/gameScore.model");
const { createAccessToken } = require("../../utils/accessToken.utils");
const overviewRouter = require("../../routes/overview.route");

// A stand-in for a mongoose query: every step gives it back, and it ends in `value`.
const query = (value) => {
  const steps = { select: () => steps, sort: () => steps, lean: async () => value };
  return steps;
};
const DONE = "64b000000000000000000009";
const asked = [];
orderModel.find = (filter) => { asked.push(filter); return query([]); };
orderModel.findOne = () => query(null);
statusModel.find = () => query([{ _id: DONE, statusName: "COMPLETED" }]);
productModel.find = () => query([]);
voucherModel.find = () => query([]);
voucherModel.countDocuments = async () => 0;
gameScoreModel.countDocuments = async () => 0;
const people = { owner: [{ role: "ADMIN" }], buyer: [{ role: "NORMAL_USER" }] };
userModel.findOne = ({ userName }) => ({ populate: async () => (people[userName] ? { userName, roles: people[userName] } : null) });

let server;
test.before(async () => {
  server = http.createServer(express().use(cookieParser()).use("/api/overview", overviewRouter));
  await new Promise((resolve) => { server.listen(0, resolve); });
});
test.after(() => server.close());
const get = (path = "", userName) =>
  fetch(`http://127.0.0.1:${server.address().port}/api/overview${path}`, { headers: userName ? { cookie: `access_token=${createAccessToken(userName, "test-secret", "1h")}` } : {} });

test("only an admin gets the overview", async () => {
  assert.equal((await get()).status, 401);
  assert.equal((await get("", "nobody")).status, 401);
  assert.equal((await get("", "buyer")).status, 403);
  assert.equal(asked.length, 0); // nothing was even looked up
  const answer = await get("", "owner");
  assert.equal(answer.status, 200);
  assert.equal(answer.headers.get("cache-control"), "no-store");
  const { sales, todo, game } = await answer.json();
  assert.deepEqual([sales.orders, todo.count, game.all.given], [0, 0, 0]);
  assert.ok(asked.some(({ status }) => status?.$nin.includes(DONE)));
});

test("a wrong period is refused, in whatever shape it comes", async () => {
  for (const path of ["?period=year", "?period[$gt]=", "?period=month&month=2999-01", "?period=month&month[$gt]="]) assert.equal((await get(path, "owner")).status, 400);
  assert.equal((await get("?period=month&month=2026-12", "owner")).status, 200);
});
