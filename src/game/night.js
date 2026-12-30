// GENERATED from src/utils/night/engine.js in the web repository by scripts/sync-game-engine.mjs. Do not edit.

// The rules of "Ca đêm ở tiệm", with no drawing in it. The backend runs a copy of this file
// (src/game/night.js there) to recompute the score from the times the player shut the door, so both
// must give the same result: whole numbers only, no Math.random. After a change here, run
// `node scripts/sync-game-engine.mjs` and update the expected shifts in both repositories.

const TICKS_PER_SECOND = 60;
const VISITORS = 22;
const STRIKES = 3; // real customers sent away before the shift ends
const CLOSE_TICKS = 24; // from the press until the door is down
const TELLS = ["eyes", "arms", "glide", "grin", "reflection", "flicker"]; // in the order they turn up
const LOOKS = 6;
const MAX_TICKS = 3 * 60 * TICKS_PER_SECOND;

const PAUSE = 84; // from one visitor being settled to the next one
const SHUT_FOR = 56;
const NEAR = 26; // the door came down less than this before they would have been inside
const POINTS = { served: 60, blocked: 40, near: 25, step: 5, steps: 8, shift: 300 };

// The first ones are always the same, so everybody meets each rule once.
const OPENING = [["guest"], ["guest"], ["creature", "eyes"], ["guest"], ["minor"], ["creature", "arms"], ["guest"], ["pair"]];

// mulberry32
const nextRandom = (game) => {
  game.random = (game.random + 0x6d2b79f5) | 0;
  let t = game.random;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return (t ^ (t >>> 14)) >>> 0;
};
const pick = (game, n) => nextRandom(game) % n;

const createShift = (seed) => ({
  random: seed | 0,
  tick: 0,
  index: 0, // how many visitors have come
  nextAt: 60,
  visitor: null, // { kind, tell, look, ask, from, arrive, follow, inside, settledAt, outcome }
  pressedAt: 0,
  shutAt: 0,
  openAt: 0,
  badRow: 0,
  goodRow: 0,
  lastLook: -1,
  strikes: 0,
  combo: 0,
  score: 0,
  served: 0,
  blocked: 0,
  met: [], // tells seen through to the end
  over: false,
  ending: "", // won, creature, minor, lost
});

const chooseKind = (game) => {
  if (OPENING[game.index]) return OPENING[game.index];
  const roll = pick(game, 20);
  let kind = roll < 9 ? "guest" : roll < 15 ? "creature" : roll < 17 ? "minor" : "pair";
  if (game.badRow >= 2 && kind !== "pair") kind = "guest";
  if (game.goodRow >= 3 && kind === "guest") kind = "creature";
  if (kind !== "creature") return [kind];
  return [kind, TELLS[pick(game, Math.min(TELLS.length, Math.floor(game.index / 2)))]];
};

const spawn = (game) => {
  const [kind, tell = ""] = chooseKind(game);
  const bad = kind === "creature" || kind === "minor";
  game.badRow = bad ? game.badRow + 1 : 0;
  game.goodRow = kind === "guest" ? game.goodRow + 1 : 0;
  let look = pick(game, LOOKS);
  if (look === game.lastLook) look = (look + 1) % LOOKS;
  game.lastLook = look;
  const arrive = game.tick + 250 - game.index * 5 + pick(game, 24);
  game.visitor = {
    kind, tell, look,
    ask: pick(game, 1000), // which product they want
    from: game.tick,
    arrive,
    follow: kind === "pair" ? arrive + 88 - game.index : 0, // when the thing behind them gets here
    inside: false,
    settledAt: 0,
    outcome: "",
  };
  game.index += 1;
};

const isLate = (game, due) => due - game.shutAt < NEAR;

const settle = (game, outcome, events) => {
  const { visitor } = game;
  visitor.settledAt = game.tick;
  visitor.outcome = outcome;
  game.nextAt = game.tick + PAUSE;
  events.push({ type: outcome, visitor });
};

const earn = (game, points, near, events) => {
  const total = points + Math.min(game.combo, POINTS.steps) * POINTS.step + (near ? POINTS.near : 0);
  game.combo += 1;
  game.score += total;
  events.push({ type: "points", points: total, near });
};

const end = (game, ending, events) => {
  game.over = true;
  game.ending = ending;
  events.push({ type: "over", ending });
};

const meet = (game, tell) => {
  if (tell && !game.met.includes(tell)) game.met.push(tell);
};

// The door has just come down in front of whoever was still outside.
const shutOut = (game, events) => {
  const { visitor } = game;
  if (visitor.kind === "guest" || (visitor.kind === "pair" && !visitor.inside)) {
    game.combo = 0;
    game.strikes += 1;
    settle(game, "refused", events);
    if (game.strikes === STRIKES) end(game, "lost", events);
    return;
  }
  game.blocked += 1;
  meet(game, visitor.kind === "creature" ? visitor.tell : visitor.kind);
  earn(game, POINTS.blocked, isLate(game, visitor.follow || visitor.arrive), events);
  settle(game, "blocked", events);
};

const canPress = (game) => Boolean(game.visitor) && !game.visitor.settledAt && !game.shutAt && !game.over;

// One sixtieth of a second. Returns what happened, for sounds and pictures.
const step = (game, pressed) => {
  if (game.over) return [];
  const events = [];
  game.tick += 1;
  const { tick } = game;

  if (pressed && canPress(game)) {
    game.pressedAt = tick;
    game.shutAt = tick + CLOSE_TICKS;
    game.openAt = game.shutAt + SHUT_FOR;
    events.push({ type: "press" });
  }
  if (game.shutAt && tick === game.openAt) {
    game.shutAt = 0;
    events.push({ type: "open" });
  }
  if (game.shutAt && tick === game.shutAt) {
    events.push({ type: "shut" });
    if (!game.visitor.settledAt) shutOut(game, events);
  }

  const { visitor } = game;
  if (visitor && !visitor.settledAt) {
    if (tick === visitor.arrive) {
      if (visitor.kind === "guest" || visitor.kind === "pair") {
        visitor.inside = true;
        game.served += 1;
        earn(game, POINTS.served, false, events);
        events.push({ type: "enter", visitor });
        if (visitor.kind === "guest") settle(game, "served", events);
      } else {
        meet(game, visitor.kind === "minor" ? "minor" : visitor.tell);
        settle(game, "caught", events);
        end(game, visitor.kind, events);
      }
    } else if (visitor.follow && tick === visitor.follow) {
      meet(game, "pair");
      settle(game, "caught", events);
      end(game, "creature", events);
    }
  }

  if (!game.over && tick >= game.nextAt && (!visitor || visitor.settledAt)) {
    if (game.index === VISITORS) {
      game.score += POINTS.shift;
      end(game, "won", events);
    } else {
      spawn(game);
      events.push({ type: "come", visitor: game.visitor });
    }
  }
  return events;
};

// Plays a whole shift from its seed and the ticks at which the player pressed.
const replay = (seed, presses) => {
  const game = createShift(seed);
  let next = 0;
  while (!game.over) {
    const pressed = presses[next] === game.tick + 1;
    if (pressed) next += 1;
    step(game, pressed);
  }
  return { score: game.score, ticks: game.tick };
};

// Ticks must be whole, rising and within a shift, or the replay would mean nothing.
const isPressList = (presses) =>
  Array.isArray(presses) &&
  presses.length <= VISITORS * 2 &&
  presses.every((tick, i) => Number.isInteger(tick) && tick > (i ? presses[i - 1] : 0) && tick <= MAX_TICKS);

module.exports = { TICKS_PER_SECOND, VISITORS, STRIKES, CLOSE_TICKS, TELLS, LOOKS, MAX_TICKS, createShift, canPress, step, replay, isPressList };
