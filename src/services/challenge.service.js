const crypto = require("crypto");
const challengeModel = require("../model/challenge.model");
const lion = require("../game/lion");
const { fail, DAY_MS } = require("./voucher.service");

const LIFE_DAYS = 14;
const MAX_PRESSES = 600; // a whole climb takes about 150
const MAX_STORED = 20000;
const MAX_PER_HOUR = 20;
const HOUR_MS = 3600000;
const NAME_LENGTH = 16;
const PHONE_DIGITS = 6;
const SKINS = ["red", "gold", "teal"];
const KEY = /^[A-Za-z0-9_-]{16}$/;
const WINDOW = 10; // jumps in a row that two people do not make alike to the tick
const DUPLICATE_KEY = 11000;

const hash = (text) => crypto.createHash("sha256").update(text).digest("base64url");

// A nickname: letters, digits and a few signs. Nothing that could be a link or a phone number.
const cleanName = (typed, max = NAME_LENGTH) => {
  if (typed === undefined || typed === null) return "";
  if (typeof typed !== "string" || typed.length > 200) throw fail(400, "Biệt danh không hợp lệ.");
  const name = typed.normalize("NFC").replace(/\s+/g, " ").trim();
  if ([...name].length > max) throw fail(400, `Biệt danh tối đa ${max} ký tự.`);
  if (!/^[\p{L}\p{M}\p{N} '_-]*$/u.test(name)) throw fail(400, "Biệt danh chỉ gồm chữ, số và khoảng trắng.");
  if ((name.match(/\p{N}/gu) || []).length >= PHONE_DIGITS) throw fail(400, "Đừng ghi số điện thoại vào biệt danh nhé.");
  return name;
};

// Plays a climb again. `moves` is what the lion did at every jump, in ticks: how long it stood, how long
// it held, when it stretched. Touches that changed nothing leave no trace in it.
const playAgain = (seed, presses) => {
  const { game, advance } = lion.createReplay(seed, presses), moves = [];
  let held = 0;
  while (!game.over) {
    for (const { type } of advance()) {
      if (type === "charge") held = game.tick;
      else if (type === "jump") moves.push([held - game.standFrom, game.tick - held, 0]);
      else if (type === "stretch") moves.at(-1)[2] = game.tick - game.since;
    }
  }
  return { game, moves };
};
const printAt = (seed, moves, i) => hash(`${seed}:${moves.slice(i, i + WINDOW).join(";")}`).slice(0, 12);
// One print for every ten jumps is stored, and every ten jumps in a row are looked up: twenty copied
// jumps or more always show.
const printsOf = (seed, moves, by) => {
  const prints = [];
  for (let i = 0; i + WINDOW <= moves.length; i += by) prints.push(printAt(seed, moves, i));
  return prints;
};

/** Whether this climb was copied from one that somebody else has shared. It belongs to whoever shared it first. */
const isCopy = async ({ seed, runId }, presses) => {
  const prints = printsOf(seed, playAgain(seed, presses).moves, 1);
  const first = prints.length > 0 && (await challengeModel.findOne({ prints: { $in: prints } }).sort({ createdAt: 1 }).lean());
  return Boolean(first) && first.runId !== runId;
};

// How many challenges each address has made in this hour. Kept in memory: one server runs the shop.
const made = new Map();
const countOne = (address, now) => {
  if (made.size > 5000) for (const [who, { from }] of made) if (now - from > HOUR_MS) made.delete(who);
  const mine = made.get(address);
  if (!mine || now - mine.from > HOUR_MS) made.set(address, { from: now, n: 1 });
  else if (mine.n >= MAX_PER_HOUR) throw fail(429, "Bạn tạo nhiều lời thách quá. Chờ một lát rồi thử lại nhé.");
  else mine.n += 1;
};

const find = async (key, now) => (typeof key === "string" && KEY.test(key) ? challengeModel.findOne({ key, expiresAt: { $gt: new Date(now) } }).lean() : null);

// The posts of today or yesterday (a climb may end after midnight), or those of the challenge it answers.
const isKnownCourse = async (seed, from, now) => {
  if (!Number.isInteger(seed)) return false;
  if (seed === lion.seedOfDay(now) || seed === lion.seedOfDay(now - DAY_MS)) return true;
  return (await find(from, now))?.seed === seed;
};

/** Stores a climb that has been played again here. `runId` is that of the signed run, if there was one. */
const createChallenge = async ({ seed, presses, name: typed, skin, from }, { address = "", runId = "", now = Date.now() } = {}) => {
  const name = cleanName(typed);
  if (!SKINS.includes(skin)) throw fail(400, "Màu lân không hợp lệ.");
  if (!lion.isPressList(presses) || presses.length > MAX_PRESSES) throw fail(400, "Lượt leo không hợp lệ.");
  countOne(address, now);
  if (!(await isKnownCourse(seed, from, now))) throw fail(400, "Hàng cột này đã cũ. Bạn leo lại một lượt rồi thách nhé.");
  const { game, moves } = playAgain(seed, presses);
  if (game.score === 0) throw fail(400, "Leo được vài cột rồi hãy thách nhé.");

  const digest = hash(JSON.stringify([lion.RULES, seed, presses, name, skin]));
  const expiresAt = new Date(now + LIFE_DAYS * DAY_MS);
  const renew = () => challengeModel.findOneAndUpdate({ digest }, { $set: { expiresAt } }, { new: true }).lean();
  const known = await renew();
  if (known) return { key: known.key, expiresAt };
  if ((await challengeModel.estimatedDocumentCount()) >= MAX_STORED) throw fail(503, "Đang có quá nhiều lời thách. Bạn thử lại sau nhé.");
  const key = crypto.randomBytes(12).toString("base64url");
  try {
    await challengeModel.create({
      key, digest, rules: lion.RULES, seed, presses, name, skin, runId, expiresAt,
      score: game.score, jump: game.jump, ending: game.ending,
      from: typeof from === "string" && KEY.test(from) ? from : "",
      prints: printsOf(seed, moves, WINDOW),
    });
  } catch (error) {
    if (error.code !== DUPLICATE_KEY) throw error;
    const twin = await renew(); // pressed twice at the same moment
    if (!twin) throw error;
    return { key: twin.key, expiresAt };
  }
  return { key, expiresAt };
};

const readChallenge = async (key, now = Date.now()) => {
  const found = await find(key, now);
  if (!found) throw fail(404, "Lời thách này đã hết hạn hoặc không còn nữa.");
  const { rules, seed, presses, name, skin, score, jump, ending, expiresAt } = found;
  return { key, rules, seed, presses, name, skin, score, jump, ending, expiresAt };
};

module.exports = { createChallenge, readChallenge, isCopy, cleanName, LIFE_DAYS, MAX_PER_HOUR, MAX_PRESSES };
