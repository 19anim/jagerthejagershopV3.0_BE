// GENERATED from src/utils/game/engine.js in the web repository by scripts/sync-game-engine.mjs. Do not edit.

// The rules of the running game, with no drawing in it. The backend runs a copy of this file
// (src/game/engine.js there) to recompute the score from the jump times, so both must give the same
// result for the same input: whole numbers only, no Math.random, no Math.sin. After a change here,
// run `node scripts/sync-game-engine.mjs` and update the expected runs in both repositories.
// The names here fit every season; what they look like is in skins.js.

const TICKS_PER_SECOND = 60;
const MAX_TICKS = 5 * 60 * TICKS_PER_SECOND;
const HEARTS = 3;
const SAFE_TICKS = 90; // no harm for this long after a hit
const VIEW = 1200; // things appear this far ahead
const PARTY_FULL = 24; // small prizes that start the party, when nothing can stop the runner
const PARTY_TICKS = 390;
const MAGNET_TICKS = 480;

const X = 100; // distances and speeds are kept in hundredths
const GRAVITY = 78;
const JUMP = 1560;
const SECOND_JUMP = 1380;
const EARLY_PRESS = 7; // a press this many ticks before landing still counts
const PULL = 330; // how far the magnet reaches
const CLOSE = 16; // clearing an obstacle by less than this earns a little extra
const SMASH_POINTS = 15;
const CLOSE_POINTS = 5;
const FULL_HEART_POINTS = 40;

// The runner stands still on screen; the ground moves. Sizes are the parts that can be hit.
const RUNNER = { x: 78, w: 50, h: 66 };
const OBSTACLES = {
  low: { w: 42, h: 46, from: 0 },
  tall: { w: 40, h: 74, from: 0 },
  wide: { w: 78, h: 38, from: 0 },
  hang: { w: 44, h: 166, from: 90 }, // hangs over the road: run under it, do not jump
};
const PRIZES = {
  small: { r: 26, points: 10, party: 1 },
  big: { r: 28, points: 30, party: 3 },
  magnet: { r: 30, points: 0, party: 0 },
  heart: { r: 30, points: 0, party: 0 },
};

// mulberry32
const nextRandom = (game) => {
  game.random = (game.random + 0x6d2b79f5) | 0;
  let t = game.random;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return (t ^ (t >>> 14)) >>> 0;
};
const pick = (game, n) => nextRandom(game) % n;

const createGame = (seed) => ({
  random: seed | 0,
  tick: 0,
  distance: 0,
  y: 0,
  vy: 0,
  jumpsLeft: 2,
  pressedAt: -99,
  hearts: HEARTS,
  safeUntil: 0,
  magnetUntil: 0,
  partyUntil: 0,
  party: 0, // how full the party bar is
  prizePoints: 0,
  score: 0,
  over: false,
  nextId: 1,
  nextObstacleAt: 900,
  nextPowerAt: 720,
  cleanSince: 0,
  obstacles: [], // { id, kind, x }
  prizes: [], // { id, kind, x, y }
  stats: { small: 0, big: 0, party: 0, smash: 0, close: 0, clean: 0 }, // for the daily missions
});

const speedAt = (tick) => Math.min(560 + Math.floor(tick / 13), 1240);

const addPrize = (game, kind, x, y) => game.prizes.push({ id: game.nextId++, kind, x, y });
const addObstacle = (game, kind, x) => game.obstacles.push({ id: game.nextId++, kind, x });

const pickObstacle = (game) => {
  const { tick } = game;
  if (tick < 900) return ["low", "wide"][pick(game, 2)]; // the first 15 seconds only have the two easy ones
  const roll = pick(game, 12);
  if (tick >= 1500 && roll < 3) return "hang";
  if (tick >= 2700 && roll < 5) return "pair"; // two in a row, which takes the second jump
  return ["low", "wide", "tall"][pick(game, 3)];
};

const spawn = (game) => {
  const speed = speedAt(game.tick);
  const units = (ticks) => Math.floor((speed * ticks) / X);
  const x = game.nextObstacleAt;
  const kind = pickObstacle(game);
  const width = kind === "pair" ? units(21) + OBSTACLES.low.w : OBSTACLES[kind].w;
  if (kind === "pair") {
    addObstacle(game, "low", x);
    addObstacle(game, "low", x + units(21));
  } else addObstacle(game, kind, x);

  const gapTicks = (kind === "pair" ? 84 : 62) + pick(game, 58) - Math.min(Math.floor(game.tick / 400), 16);
  const gap = units(gapTicks);
  const middle = x + Math.floor(width / 2);
  const between = x + width + Math.floor((gap - width) / 2);
  const layout = pick(game, 10);

  if (game.tick >= game.nextPowerAt) {
    const power = game.hearts < HEARTS && pick(game, 5) < 3 ? "heart" : "magnet";
    addPrize(game, power, between, 128);
    game.nextPowerAt = game.tick + 780 + pick(game, 420);
  } else if (kind === "hang") {
    [-1, 0, 1].forEach((i) => addPrize(game, "small", middle + i * 50, 36)); // stay low for these
  } else if (kind === "pair") {
    [-1, 0, 1].forEach((i) => addPrize(game, "small", middle + i * units(9), i ? 190 : 222));
  } else if (layout < 3) {
    // An arch over the obstacle, along the jump.
    [[-1, 118], [0, 150], [1, 118]].forEach(([i, y]) => addPrize(game, "small", middle + i * units(9), y));
  } else if (layout < 6) {
    // A row on the ground, in the middle of the gap.
    [-1, 0, 1].forEach((i) => addPrize(game, "small", between + i * 46, 36));
  } else if (layout < 8) {
    addPrize(game, "big", middle, 245); // needs a second jump
  }
  game.nextObstacleAt = x + gap;
};

const collect = (game, prize, events) => {
  const { points, party } = PRIZES[prize.kind];
  const partying = game.tick < game.partyUntil;
  let earned = partying ? points * 2 : points;
  if (prize.kind === "magnet") game.magnetUntil = game.tick + MAGNET_TICKS;
  if (prize.kind === "heart") {
    if (game.hearts < HEARTS) game.hearts += 1;
    else earned = FULL_HEART_POINTS;
  }
  if (party) game.stats[prize.kind] += 1;
  game.prizePoints += earned;
  events.push({ type: "prize", prize, points: earned });
  if (partying || !party) return;
  game.party += party;
  if (game.party >= PARTY_FULL) {
    game.party = 0;
    game.partyUntil = game.tick + PARTY_TICKS;
    game.stats.party += 1;
    events.push({ type: "party" });
  }
};

const pullTowards = (prize, x, y) => {
  const dx = x - prize.x, dy = y - prize.y;
  if (dx > 120 || dx < -PULL) return;
  prize.x += Math.trunc(dx / 7) + Math.sign(dx);
  prize.y += Math.trunc(dy / 7) + Math.sign(dy);
};

// One sixtieth of a second. Returns what happened, for sounds and sparks.
const step = (game, pressed) => {
  if (game.over) return [];
  const events = [];
  game.tick += 1;
  game.distance += speedAt(game.tick);
  const run = Math.floor(game.distance / X);

  if (pressed) game.pressedAt = game.tick;
  const grounded = game.y === 0 && game.vy === 0;
  if (grounded) game.jumpsLeft = 2;
  if (game.pressedAt > 0 && game.tick - game.pressedAt <= EARLY_PRESS && (grounded || (pressed && game.jumpsLeft > 0))) {
    game.vy = grounded ? JUMP : SECOND_JUMP;
    game.jumpsLeft = grounded ? 1 : 0;
    game.pressedAt = -99;
    events.push({ type: "jump" });
  }
  if (game.vy !== 0 || game.y > 0) {
    game.y += game.vy;
    game.vy -= GRAVITY;
    if (game.y <= 0) {
      game.y = 0;
      game.vy = 0;
      events.push({ type: "land" });
    }
  }

  while (game.nextObstacleAt < run + VIEW) spawn(game);

  const left = run + RUNNER.x, right = left + RUNNER.w;
  const feet = Math.floor(game.y / X), head = feet + RUNNER.h;
  const partying = game.tick < game.partyUntil;

  if (partying || game.tick < game.magnetUntil) {
    game.prizes.forEach((prize) => PRIZES[prize.kind].party && pullTowards(prize, left + 25, feet + 33));
  }
  game.prizes = game.prizes.filter((prize) => {
    const { r } = PRIZES[prize.kind];
    if (prize.x + r > left && prize.x - r < right && prize.y + r > feet && prize.y - r < head) {
      collect(game, prize, events);
      return false;
    }
    return prize.x > run - 200;
  });

  game.obstacles = game.obstacles.filter((obstacle) => {
    const { kind, x } = obstacle;
    const { w, h, from } = OBSTACLES[kind];
    if (x < right && x + w > left) {
      if (feet < h && head > from) {
        if (partying) {
          game.stats.smash += 1;
          game.prizePoints += SMASH_POINTS;
          events.push({ type: "smash", obstacle, points: SMASH_POINTS });
          return false;
        }
        obstacle.touched = true;
        if (game.tick >= game.safeUntil) {
          game.hearts -= 1;
          game.safeUntil = game.tick + SAFE_TICKS;
          game.party = Math.floor(game.party / 2);
          game.cleanSince = game.tick;
          events.push({ type: "hit", obstacle });
        }
      } else if (from === 0) obstacle.room = Math.min(obstacle.room ?? 999, feet - h);
    } else if (x + w <= left && !obstacle.passed) {
      obstacle.passed = true;
      if (!obstacle.touched && obstacle.room < CLOSE && !partying) {
        game.stats.close += 1;
        game.prizePoints += CLOSE_POINTS;
        events.push({ type: "close", obstacle, points: CLOSE_POINTS });
      }
    }
    return x > run - 200;
  });
  // A moment to find your feet when the party ends.
  if (game.tick === game.partyUntil) {
    game.safeUntil = Math.max(game.safeUntil, game.tick + 45);
    events.push({ type: "partyOver" });
  }

  game.stats.clean = Math.max(game.stats.clean, game.tick - game.cleanSince);
  game.score = Math.floor(run / 100) + game.prizePoints;
  if (game.hearts === 0 || game.tick >= MAX_TICKS) {
    game.over = true;
    events.push({ type: "over" });
  }
  return events;
};

// Plays a whole run from its seed and the ticks at which the player pressed.
const replay = (seed, presses) => {
  const game = createGame(seed);
  let next = 0;
  while (!game.over) {
    const pressed = presses[next] === game.tick + 1;
    if (pressed) next += 1;
    step(game, pressed);
  }
  return { score: game.score, ticks: game.tick };
};

// Ticks must be whole, rising and within a run, or the replay would mean nothing.
const isPressList = (presses) =>
  Array.isArray(presses) &&
  presses.length <= MAX_TICKS / 2 &&
  presses.every((tick, i) => Number.isInteger(tick) && tick > (i ? presses[i - 1] : 0) && tick <= MAX_TICKS);

module.exports = { TICKS_PER_SECOND, MAX_TICKS, HEARTS, SAFE_TICKS, VIEW, PARTY_FULL, PARTY_TICKS, MAGNET_TICKS, RUNNER, OBSTACLES, PRIZES, createGame, step, replay, isPressList };
