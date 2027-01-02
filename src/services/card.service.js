const crypto = require("crypto");
const cardModel = require("../model/card.model");
const { readGift, cardYear, showCard } = require("./gift.service");
const { TET } = require("./schedule.service");
const { DAY_MS, addDays, dayKey, dayStart } = require("../utils/vnTime.utils");

// Tết cards for everybody, without an order. Whatever is written here is shown under the shop's name, so a card may
// hold no link and no phone number, its receiver can report it, and it is gone two months after Tết.
const SEASON = { before: 60, after: 15 }; // days around the first day of Tết; the site has the same
const KEPT_DAYS = 60;
const HOUR_MS = 3600000;
const PER_HOUR = { address: 15, all: 600 }; // many phones share one address
const MAX_STORED = 50000;
const HIDE_AT = 3; // reports from different people, before the shop has looked
const PAGE = 20;
const KEY = /^[\w-]{16}$/;

const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const hash = (text) => crypto.createHash("sha256").update(text).digest("base64url").slice(0, 22);

// Names of sites with one of the usual endings, not every dot: "an khang.thịnh vượng" is only a missing space.
const LINK = /:\/\/|www\.|[\p{L}\p{N}-]\s*\.\s*(?:com|net|org|vn|info|xyz|top|shop|site|online|club|vip|link|ly|io|app|cc|live|store|pro|bet|win|me|gl|tk)(?![\p{L}\p{N}])/iu;
const PHONE = /(?:\p{Nd}[\s.,\-()_/]*){9,}/u;
const assertHarmless = (texts) => {
  const plain = texts.map((text) => text.normalize("NFKC"));
  if (plain.some((text) => LINK.test(text))) throw fail(400, "Thiệp không ghi được link, bạn bỏ ra giúp nhé.");
  if (plain.some((text) => PHONE.test(text))) throw fail(400, "Thiệp không ghi được số điện thoại, bạn bỏ ra giúp nhé.");
};

// The Tết whose season it is, as "2027-02-06", or undefined.
const currentTet = (now) => {
  const today = dayKey(new Date(now));
  return TET.find((day) => today >= addDays(day, -SEASON.before) && today <= addDays(day, SEASON.after));
};

// Kept in memory: one server runs the shop.
let made = [];
const countOne = (address, now) => {
  made = made.filter(({ at }) => now - at < HOUR_MS);
  if (made.length >= PER_HOUR.all || made.filter((one) => one.address === address).length >= PER_HOUR.address) {
    throw fail(429, "Bạn làm nhiều thiệp quá, nghỉ tay một lát rồi làm tiếp nhé.");
  }
  made.push({ address, at: now });
};

const createCard = async (body, { address = "", now = Date.now() } = {}) => {
  const tet = currentTet(now);
  if (!tet) throw fail(409, "Thiệp Tết mở lại trước Tết hai tháng, bạn quay lại sau nhé.");
  const { to, from, wish, design, key } = readGift(body || {});
  assertHarmless([to, from, wish, `${to} ${wish} ${from}`]);
  countOne(address, now);
  if ((await cardModel.estimatedDocumentCount()) >= MAX_STORED) throw fail(503, "Đang có quá nhiều thiệp, bạn thử lại sau nhé.");
  const expiresAt = new Date(dayStart(tet).getTime() + KEPT_DAYS * DAY_MS);
  await cardModel.create({ key, to, from, wish, design, expiresAt });
  return { key, to, design, expiresAt };
};

const notFound = () => fail(404, "Không tìm thấy tấm thiệp này.");

/** What the link of a card shows, whether it came with an order or not. Only a free one can be reported. */
const openCard = async (key, now = Date.now()) => {
  const card = KEY.test(String(key)) && (await cardModel.findOne({ key: String(key), status: { $ne: "HIDDEN" }, expiresAt: { $gt: new Date(now) } }).lean());
  if (!card) return showCard(key);
  const { to, from, wish, design, createdAt } = card;
  return { to, from, wish, design, year: cardYear(createdAt), isFree: true };
};

/** Returns the card when the shop should hear of it: at the first report, and when it is hidden. */
const reportCard = async (key, { address = "", now = Date.now() } = {}) => {
  const reporter = hash(`${key}:${address}`);
  const card = KEY.test(String(key)) && (await cardModel.findOneAndUpdate(
    { key: String(key), status: { $ne: "HIDDEN" }, reporters: { $ne: reporter } },
    { $inc: { reports: 1 }, $push: { reporters: { $each: [reporter], $slice: -50 } }, $set: { reportedAt: new Date(now) } },
    { new: true }
  ).lean());
  // Reported twice, hidden already or never there: the answer is the same, so it tells nothing.
  if (!card || card.status === "KEPT") return null;
  if (card.reports < HIDE_AT) return card.reports === 1 ? card : null;
  const hidden = await cardModel.findOneAndUpdate({ _id: card._id, status: "LIVE" }, { $set: { status: "HIDDEN" } }, { new: true }).lean();
  return hidden;
};

// ---- for the shop. It reads what was reported or what it has the link of, not everybody's letters.
const FIELDS = "key to from wish design status reports reportedAt createdAt";
const listCards = async ({ tab, page } = {}) => {
  const filters = { REPORTED: { reports: { $gt: 0 }, status: "LIVE" }, HIDDEN: { status: "HIDDEN" }, KEPT: { status: "KEPT" } };
  const filter = filters[tab] || filters.REPORTED, wanted = Math.min(Math.max(Math.trunc(Number(page)) || 1, 1), 1000);
  const [cards, total, ...counts] = await Promise.all([
    cardModel.find(filter).sort({ reportedAt: -1, _id: -1 }).skip((wanted - 1) * PAGE).limit(PAGE).select(FIELDS).lean(),
    cardModel.estimatedDocumentCount(),
    ...Object.values(filters).map((one) => cardModel.countDocuments(one)),
  ]);
  const byTab = Object.fromEntries(Object.keys(filters).map((name, i) => [name, counts[i]]));
  return { cards, total, counts: byTab, pages: Math.max(1, Math.ceil(byTab[filters[tab] ? tab : "REPORTED"] / PAGE)) };
};
const findCard = async (key) => {
  const card = KEY.test(String(key)) && (await cardModel.findOne({ key: String(key) }).select(FIELDS).lean());
  if (!card) throw fail(404, "Không có thiệp miễn phí nào ở link này.");
  return card;
};
const moderateCard = async (key, status) => {
  if (!["HIDDEN", "KEPT"].includes(status)) throw fail(400, "Trạng thái không hợp lệ.");
  const card = KEY.test(String(key)) && (await cardModel.findOneAndUpdate({ key: String(key) }, { $set: { status } }, { new: true }).select(FIELDS).lean());
  if (!card) throw fail(404, "Không tìm thấy tấm thiệp này.");
  return card;
};

module.exports = { PER_HOUR, HIDE_AT, assertHarmless, currentTet, createCard, openCard, reportCard, listCards, findCard, moderateCard };
