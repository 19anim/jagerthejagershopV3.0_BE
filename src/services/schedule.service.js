const { ShopSetting } = require("../model/shopSetting.model");
const { DAY_MS, dayKey, dayStart, addDays, dayText } = require("../utils/vnTime.utils");

// On which days the shop delivers: the day a buyer may choose, the days off and the last order day before Tết.
// Everything is the owner's (admin page "Lịch giao hàng"). Nothing set means nothing shown and nothing promised.
// Days are keys like "2027-02-04", always in Vietnam.
const PARTS = ["morning", "afternoon", "evening"];
const PART_TEXT = { morning: "buổi sáng", afternoon: "buổi chiều", evening: "buổi tối" };
const DEFAULT_SCHEDULE = {
  enabled: false,
  daysAhead: 14,
  parts: [
    { key: "morning", on: true, from: 8, until: 12 },
    { key: "afternoon", on: true, from: 13, until: 17 },
    { key: "evening", on: true, from: 18, until: 21 },
  ],
  closed: [], // { from, to }, both days included
  lastOrderDay: "", // for parcels with GHN, to arrive before Tết
  notice: { vi: "", en: "", until: "" },
};
// The first day of Tết in Vietnam. Add the next years in time: without them no last order day can be set.
const TET = ["2027-02-06", "2028-01-26", "2029-02-13", "2030-02-02", "2031-01-23", "2032-02-11"];
const NEAR_DAYS = 7; // from when the product page and the cart speak of a day off or the last order day
const MAX = { daysAhead: 60, closed: 12, closedDays: 60, lastOrderDays: 60, notice: 200 };

const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const daysBetween = (from, to) => Math.round((dayStart(to) - dayStart(from)) / DAY_MS);
const isClosedOn = ({ closed }, day) => closed.some(({ from, to }) => day >= from && day <= to);

const loadSchedule = async () => {
  const saved = (await ShopSetting.findOne({ key: "main" }).lean())?.schedule;
  return { ...DEFAULT_SCHEDULE, ...saved, notice: { ...DEFAULT_SCHEDULE.notice, ...saved?.notice } };
};

// Whether the shop has a day off now.
const isDayOff = (settings, now = new Date()) => isClosedOn(settings, dayKey(now));

// What buyers see. Each day has the parts that can still be chosen; a day without any says why: "OFF" is a day off,
// "LATE" is today after the last part has begun. A part of today can be chosen until it begins.
const scheduleOf = (settings, now = new Date()) => {
  const { enabled, daysAhead, closed, lastOrderDay, notice } = settings;
  const today = dayKey(now);
  const hour = (now - dayStart(today)) / 3600000;
  const parts = settings.parts.filter(({ on }) => on).map(({ key, from, until }) => ({ key, from, until }));
  const days = enabled
    ? Array.from({ length: daysAhead + 1 }, (_, ahead) => {
      const day = addDays(today, ahead);
      if (isClosedOn(settings, day)) return { day, reason: "OFF", parts: [] };
      const open = parts.filter(({ from }) => ahead > 0 || hour < from).map(({ key }) => key);
      return { day, reason: open.length ? null : "LATE", parts: open };
    })
    : [];
  let nextOpenDay = today;
  while (isClosedOn(settings, nextOpenDay)) nextOpenDay = addDays(nextOpenDay, 1);
  const tet = lastOrderDay && TET.find((day) => day > lastOrderDay);
  const left = tet ? daysBetween(today, lastOrderDay) : 0;
  return {
    today, enabled, parts: enabled ? parts : [], days,
    closed: closed.filter(({ to }) => to >= today).map(({ from, to }) => ({ from, to, isNear: daysBetween(today, from) <= NEAR_DAYS })),
    reopensOn: nextOpenDay === today ? null : nextOpenDay,
    lastOrder: tet && today < tet ? { day: lastOrderDay, tet, isPast: left < 0, isNear: left >= 0 && left <= NEAR_DAYS } : null,
    notice: notice.vi && (!notice.until || today <= notice.until) ? { vi: notice.vi, en: notice.en || notice.vi } : null,
  };
};
const currentSchedule = async (now) => scheduleOf(await loadSchedule(), now);

const hours = ({ from, until }) => `${from}h đến ${until}h`;
const deliveryDayText = ({ day, part, ...slot }) => `${dayText(day)}, ${PART_TEXT[part]} (${hours(slot)})`;

// The day a buyer chose, looked at again when the order arrives: the page may have been open past midnight, or the owner
// has changed something since. Null without one, as in every order from before.
const readDeliveryDay = async (wanted, by, now) => {
  if (wanted === undefined || wanted === null) return null;
  const { day, part, from, until } = wanted;
  if (typeof day !== "string" || !/^\d{4}-\d\d-\d\d$/.test(day) || !PARTS.includes(part)) throw fail(400, "Ngày giao không hợp lệ.");
  if (by !== "GRAB") throw fail(409, `${by === "GRAB_4H" ? "Giao trong 4 tiếng" : "Đơn gửi GHN"} không hẹn ngày giao được. Vui lòng chọn lại cách giao.`);
  const schedule = await currentSchedule(now);
  if (!schedule.enabled) throw fail(409, "Shop vừa ngừng nhận hẹn ngày giao. Vui lòng xem lại rồi đặt lại.");
  const chosen = schedule.days.find((one) => one.day === day);
  if (!chosen) throw fail(409, "Ngày giao bạn chọn không còn đặt được. Vui lòng chọn ngày khác.");
  if (chosen.reason === "OFF") throw fail(409, `Shop nghỉ ${dayText(day)}. Vui lòng chọn ngày khác.`);
  const slot = schedule.parts.find(({ key }) => key === part);
  if (!slot) throw fail(409, `Shop không còn giao ${PART_TEXT[part]}. Vui lòng chọn buổi khác.`);
  if (!chosen.parts.includes(part)) throw fail(409, `Đã quá giờ hẹn giao ${PART_TEXT[part]} hôm nay. Vui lòng chọn buổi khác.`);
  if (slot.from !== from || slot.until !== until) throw fail(409, `Giờ giao ${PART_TEXT[part]} vừa đổi thành ${hours(slot)}. Vui lòng xem lại rồi đặt lại.`);
  return { day, part, from, until };
};

const cleanDay = (value, message) => {
  const day = String(value ?? "");
  const time = /^20\d\d-\d\d-\d\d$/.test(day) ? Date.parse(`${day}T00:00:00Z`) : NaN;
  // 30 February would silently become 2 March.
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== day) throw fail(400, message);
  return day;
};
const cleanWhole = (value, min, max, message) => {
  if (!Number.isInteger(value) || value < min || value > max) throw fail(400, message);
  return value;
};
const cleanText = (text) => {
  const clean = String(text ?? "").normalize("NFC").replace(/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2060-\u2069]+/g, " ").trim();
  if (clean.length > MAX.notice) throw fail(400, `Lời nhắn dài tối đa ${MAX.notice} ký tự.`);
  return clean;
};

// In order, and touching ones as one: "5 to 7" and "8 to 10" are one rest.
const cleanClosed = (list) => {
  if (!Array.isArray(list) || list.length > MAX.closed) throw fail(400, `Nhập tối đa ${MAX.closed} đợt nghỉ.`);
  const ranges = list.map((one) => {
    const from = cleanDay(one?.from, "Mỗi đợt nghỉ cần ngày bắt đầu và ngày kết thúc.");
    const to = cleanDay(one?.to, "Mỗi đợt nghỉ cần ngày bắt đầu và ngày kết thúc.");
    if (to < from) throw fail(400, "Ngày kết thúc đợt nghỉ phải từ ngày bắt đầu trở đi.");
    if (daysBetween(from, to) >= MAX.closedDays) throw fail(400, `Mỗi đợt nghỉ dài tối đa ${MAX.closedDays} ngày.`);
    return { from, to };
  }).sort((a, b) => a.from.localeCompare(b.from));
  return ranges.reduce((merged, range) => {
    const last = merged.at(-1);
    if (!last || range.from > addDays(last.to, 1)) return [...merged, range];
    return [...merged.slice(0, -1), { from: last.from, to: range.to > last.to ? range.to : last.to }];
  }, []);
};

const cleanLastOrderDay = (value) => {
  if (!value) return "";
  const day = cleanDay(value, "Ngày đặt cuối không hợp lệ.");
  const tet = TET.find((one) => one > day);
  if (!tet || daysBetween(day, tet) > MAX.lastOrderDays) throw fail(400, `Ngày đặt cuối phải nằm trong ${MAX.lastOrderDays} ngày trước Tết.`);
  return day;
};

const cleanPart = (parts, key) => {
  const part = Array.isArray(parts) ? parts.find((one) => one?.key === key) : null;
  const wrong = `Giờ giao ${PART_TEXT[key]} phải là giờ chẵn từ 0 đến 24.`;
  const from = cleanWhole(part?.from, 0, 24, wrong);
  const until = cleanWhole(part?.until, 0, 24, wrong);
  if (until <= from) throw fail(400, `Giờ kết thúc ${PART_TEXT[key]} phải sau giờ bắt đầu.`);
  return { key, on: part.on === true, from, until };
};

const cleanNotice = ({ vi, en, until } = {}) => {
  const notice = { vi: cleanText(vi), en: cleanText(en), until: until ? cleanDay(until, "Ngày ẩn lời nhắn không hợp lệ.") : "" };
  if (notice.en && !notice.vi) throw fail(400, "Lời nhắn cần có tiếng Việt.");
  return notice;
};

const saveSchedule = async (body) => {
  const schedule = {
    enabled: body?.enabled === true,
    daysAhead: cleanWhole(body?.daysAhead, 1, MAX.daysAhead, `Số ngày đặt trước phải từ 1 đến ${MAX.daysAhead}.`),
    parts: PARTS.map((key) => cleanPart(body?.parts, key)),
    closed: cleanClosed(body?.closed),
    lastOrderDay: cleanLastOrderDay(body?.lastOrderDay),
    notice: cleanNotice(body?.notice || {}),
  };
  if (schedule.enabled && !schedule.parts.some(({ on }) => on)) throw fail(400, "Chọn ít nhất một buổi giao trước khi mở hẹn ngày.");
  await ShopSetting.findOneAndUpdate({ key: "main" }, { $set: { schedule } }, { upsert: true, setDefaultsOnInsert: true });
  return schedule;
};

module.exports = { TET, DEFAULT_SCHEDULE, loadSchedule, isDayOff, scheduleOf, currentSchedule, deliveryDayText, readDeliveryDay, saveSchedule };
