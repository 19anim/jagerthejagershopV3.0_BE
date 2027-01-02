// Days and months of the shop: Vietnam is always 7 hours ahead of UTC, whatever clock the server has.
const DAY_MS = 86400000;
const VN_OFFSET_MS = 7 * 3600000;

const dayKey = (date) => new Date(date.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10); // "2027-01-18"
const monthKey = (date) => dayKey(date).slice(0, 7);
const dayStart = (key) => new Date(Date.parse(`${key}T00:00:00Z`) - VN_OFFSET_MS);
const monthStart = (key) => dayStart(`${key}-01`);
const shiftMonth = (key, months) => {
  const [year, month] = key.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 + months, 1)).toISOString().slice(0, 7);
};

module.exports = { DAY_MS, dayKey, monthKey, dayStart, monthStart, shiftMonth };
