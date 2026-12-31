const test = require("node:test");
const assert = require("node:assert/strict");
Object.assign(process.env, { ACCESS_TOKEN_SECRET: "test-secret", TELEGRAM_BOT_TOKEN: "1:test", TELEGRAM_WEBHOOK_URL: "https://example.com/webhook" });
const TelegramBot = require("node-telegram-bot-api");
const telegramController = require("../app/controllers/telegram.controller");
const { init } = require("./bot");

test("updates count only with the secret that Telegram was given", async () => {
  let given, accept;
  const seen = [];
  TelegramBot.prototype.setMyCommands = async () => {};
  TelegramBot.prototype.setWebHook = (_url, { secret_token }) => { given = secret_token; return new Promise((resolve) => { accept = resolve; }); };
  TelegramBot.prototype.processUpdate = (update) => { seen.push(update); };
  const send = async (secret) => {
    let code;
    await telegramController.webhook({ body: {}, get: () => secret }, { sendStatus: (status) => { code = status; } });
    return code;
  };
  init();
  assert.match(given, /^[\w-]{1,256}$/);
  assert.equal(await send(undefined), 200); // Telegram has not taken the secret yet
  accept();
  await new Promise(setImmediate);
  assert.equal(await send(undefined), 401);
  assert.equal(await send("wrong"), 401);
  assert.equal(await send(given), 200);
  assert.equal(seen.length, 2);
});
