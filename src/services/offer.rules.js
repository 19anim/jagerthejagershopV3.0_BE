// How combos and quantity prices change what goods cost. No database here: the same rules are used for the cart, for
// discount codes, for the order itself and for the Telegram bot.
//
// - The cart only holds bottles. Which combos it contains is found here, and the cheapest mix wins.
// - A bottle counts for one offer: inside a combo it does not count towards a quantity price.
// - A quantity price is for every bottle of that product outside the combos, once there are enough of them.
// - An offer that is not cheaper than buying without it is never used.
const MAX_STEPS = 20000; // the search stops here; until then it has tried the combos that save most first

const sum = (list, value) => list.reduce((total, one) => total + value(one), 0);
const idOf = (value) => String(value?._id || value);

// The quantity prices that are still below the product's own price, smallest quantity first.
const tiersOf = ({ price, quantityPrices }) =>
  (quantityPrices || []).filter((tier) => tier.from > 1 && tier.price > 0 && tier.price < price).sort((a, b) => a.from - b.from);

const tierFor = (line, quantity) =>
  tiersOf(line).filter(({ from }) => quantity >= from).reduce((best, tier) => (!best || tier.price < best.price ? tier : best), null);
const costOf = (line, quantity) => quantity * (tierFor(line, quantity)?.price ?? line.price);

const isOnDay = ({ startDay, endDay }, today) => (!startDay || startDay <= today) && (!endDay || today <= endDay);

// A combo with what its bottles cost, or null when a product is gone. `products` is a Map from id to product.
//   normal   the bottles at their own prices
//   without  the bottles bought without the combo, quantity prices included
//   sets     how many combos the stock is enough for
const describeCombo = (combo, products) => {
  const parts = combo.items.map(({ product, quantity }) => ({ product: products.get(idOf(product)), quantity }));
  if (parts.length === 0 || parts.some(({ product }) => !product)) return null;
  const line = (product) => ({ price: product.priceInInteger, quantityPrices: product.quantityPrices });
  const normal = sum(parts, ({ product, quantity }) => product.priceInInteger * quantity);
  return {
    id: idOf(combo), name: combo.name, price: combo.price, parts, normal, saving: normal - combo.price,
    without: sum(parts, ({ product, quantity }) => costOf(line(product), quantity)),
    sets: Math.min(...parts.map(({ product, quantity }) => Math.floor(Math.max(product.stock || 0, 0) / quantity))),
  };
};
const isWorthIt = ({ price, without }) => price > 0 && price < without;

// How often to use each combo so that everything together costs least. Returns [[combo, times], ...].
const bestMix = (lines, combos) => {
  const left = new Map(lines.map(({ item, quantity }) => [String(item), quantity]));
  const needs = combos.map(({ parts }) => parts.map(({ product, quantity }) => [idOf(product), quantity]));
  const restCost = () => sum(lines, (line) => costOf(line, left.get(String(line.item))));
  const times = combos.map(() => 0);
  let best = { cost: restCost(), times: [...times] };
  let steps = 0;
  const take = (i, n) => needs[i].forEach(([id, quantity]) => left.set(id, left.get(id) - quantity * n));
  const search = (i, spent) => {
    steps += 1;
    if (steps > MAX_STEPS) return;
    if (i === combos.length) {
      const cost = spent + restCost();
      if (cost < best.cost) best = { cost, times: [...times] };
      return;
    }
    const most = Math.min(...needs[i].map(([id, quantity]) => Math.floor(left.get(id) / quantity)));
    for (let n = most; n >= 0 && steps <= MAX_STEPS; n -= 1) {
      take(i, n);
      times[i] = n;
      search(i + 1, spent + combos[i].price * n);
      take(i, -n);
    }
    times[i] = 0;
  };
  if (combos.length > 0) search(0, 0);
  return combos.map((combo, i) => [combo, best.times[i]]).filter(([, n]) => n > 0);
};

// Splits a price over some amounts in proportion, in whole đồng that add up to exactly that price.
const share = (price, amounts) => {
  const all = sum(amounts, (amount) => amount);
  let seen = 0;
  let given = 0;
  return amounts.map((amount) => {
    seen += amount;
    const part = Math.round((price * seen) / all) - given;
    given += part;
    return part;
  });
};

const quantities = (lines) => new Map(lines.map(({ item, quantity }) => [String(item), quantity]));

// `lines` are [{ item, quantity, name, price, quantityPrices }], one for each product; `combos` come from describeCombo.
// Each line comes back with `amount`, what is paid for it: codes and the order history work with that. `left` is how
// many bottles of each product are in no combo.
const priceCart = (lines, combos = []) => {
  const inCart = quantities(lines);
  const fitting = combos
    .filter((combo) => isWorthIt(combo) && combo.parts.every(({ product, quantity }) => (inCart.get(idOf(product)) || 0) >= quantity))
    .sort((a, b) => b.saving - a.saving || a.id.localeCompare(b.id));

  const amounts = new Map(lines.map(({ item }) => [String(item), 0]));
  const left = quantities(lines);
  const offers = [];
  for (const [combo, count] of bestMix(lines, fitting)) {
    const shares = share(combo.price * count, combo.parts.map(({ product, quantity }) => product.priceInInteger * quantity));
    combo.parts.forEach(({ product, quantity }, i) => {
      const id = idOf(product);
      amounts.set(id, amounts.get(id) + shares[i]);
      left.set(id, left.get(id) - quantity * count);
    });
    offers.push({ kind: "COMBO", ref: combo.id, name: combo.name, count, saving: combo.saving * count });
  }
  for (const line of lines) {
    const id = String(line.item);
    const count = left.get(id);
    const tier = tierFor(line, count);
    amounts.set(id, amounts.get(id) + costOf(line, count));
    if (tier) offers.push({ kind: "QUANTITY", ref: id, name: line.name, count, from: tier.from, unitPrice: tier.price, saving: (line.price - tier.price) * count });
  }

  const priced = lines.map((line) => ({ ...line, amount: amounts.get(String(line.item)) }));
  const subtotal = sum(lines, ({ price, quantity }) => price * quantity);
  const total = sum(priced, ({ amount }) => amount);
  return { lines: priced, offers, subtotal, discount: subtotal - total, total, left };
};

const timesUsed = ({ offers }, { id }) => offers.find(({ kind, ref }) => kind === "COMBO" && ref === id)?.count || 0;

// The one combo worth naming next to this cart: at least half of it is there already and in no other combo, the missing
// bottles are in stock, and together it is cheaper than adding them at their own price. Null when there is none.
const suggestCombo = (lines, combos, priced = priceCart(lines, combos)) => {
  const inCart = quantities(lines);
  const look = (combo) => {
    const missing = combo.parts
      .map(({ product, quantity }) => ({ product, quantity: Math.max(quantity - (priced.left.get(idOf(product)) || 0), 0) }))
      .filter(({ quantity }) => quantity > 0);
    const lacking = sum(missing, ({ quantity }) => quantity);
    if (lacking === 0 || lacking > sum(combo.parts, ({ quantity }) => quantity) / 2) return null;
    if (missing.some(({ product, quantity }) => (product.stock || 0) < (inCart.get(idOf(product)) || 0) + quantity)) return null;
    const more = new Map(lines.map((line) => [String(line.item), { ...line }]));
    for (const { product, quantity } of missing) {
      const id = idOf(product);
      if (more.has(id)) more.get(id).quantity += quantity;
      else more.set(id, { item: id, quantity, name: product.name, price: product.priceInInteger, quantityPrices: product.quantityPrices });
    }
    const next = priceCart([...more.values()], combos);
    const saving = priced.total + sum(missing, ({ product, quantity }) => product.priceInInteger * quantity) - next.total;
    return saving > 0 && timesUsed(next, combo) > timesUsed(priced, combo) ? { combo, missing, saving, extra: next.total - priced.total } : null;
  };
  return combos.filter(isWorthIt).map(look).filter(Boolean)
    .sort((a, b) => b.saving - a.saving || a.extra - b.extra || a.combo.id.localeCompare(b.combo.id))[0] || null;
};

module.exports = { tiersOf, isOnDay, describeCombo, isWorthIt, share, priceCart, suggestCombo };
