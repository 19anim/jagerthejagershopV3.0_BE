// GENERATED from src/utils/game/engine.js in the web repository by scripts/sync-game-engine.mjs. Do not edit.

// The rules of the running game, with no drawing in it. The backend runs a copy of this file
// (src/game/engine.js there) to recompute the score from the jump times, so both must give the same
// result for the same input: whole numbers only, no Math.random, no Math.sin. After a change here,
// run `node scripts/sync-game-engine.mjs` and update the expected runs in both test files.

const TICKS_PER_SECOND = 60;
const MAX_TICKS = 5 * 60 * TICKS_PER_SECOND;
const HEARTS = 3;
const SAFE_TICKS = 90; // no harm for this long after a hit
const VIEW = 1200; // things appear this far ahead

const X = 100; // distances and speeds are kept in hundredths
const GRAVITY = 78;
const JUMP = 1560;
const SECOND_JUMP = 1380;
const EARLY_PRESS = 7; // a press this many ticks before landing still counts

// The runner stands still on screen; the ground moves. Sizes are the parts that can be hit.
const RUNNER = { x: 78, w: 50, h: 66 };
const OBSTACLES = {
  jar: { w: 42, h: 46 },
  kumquat: { w: 40, h: 74 },
  firecracker: { w: 78, h: 38 },
};
const PRIZES = { envelope: { r: 26, points: 10 }, blossom: { r: 28, points: 30 } };
const KINDS = Object.keys(OBSTACLES);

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
  prizePoints: 0,
  score: 0,
  over: false,
  nextId: 1,
  nextObstacleAt: 900,
  obstacles: [], // { id, kind, x }
  prizes: [], // { id, kind, x, y }
});

const speedAt = (tick) => Math.min(560 + Math.floor(tick / 13), 1240);

const addPrize = (game, kind, x, y) => game.prizes.push({ id: game.nextId++, kind, x, y });

const spawn = (game) => {
  const x = game.nextObstacleAt;
  const speed = speedAt(game.tick);
  const calm = game.tick < 900; // the first 15 seconds only have the two low ones
  const kind = calm ? ["jar", "firecracker"][pick(game, 2)] : KINDS[pick(game, KINDS.length)];
  game.obstacles.push({ id: game.nextId++, kind, x });

  const gapTicks = 62 + pick(game, 58) - Math.min(Math.floor(game.tick / 400), 16);
  const gap = Math.floor((speed * gapTicks) / X);
  const middle = x + OBSTACLES[kind].w / 2;
  const step = Math.floor((speed * 9) / X);
  const layout = pick(game, 10);
  if (layout < 3) {
    // An arch over the obstacle, along the jump.
    [[-1, 118], [0, 150], [1, 118]].forEach(([i, y]) => addPrize(game, "envelope", middle + i * step, y));
  } else if (layout < 6) {
    // A row on the ground, in the middle of the gap.
    [-1, 0, 1].forEach((i) => addPrize(game, "envelope", middle + Math.floor(gap / 2) + i * 46, 36));
  } else if (layout === 6) {
    addPrize(game, "blossom", middle, 245); // needs a second jump
  }
  game.nextObstacleAt = x + gap;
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

  game.prizes = game.prizes.filter((prize) => {
    const { r, points } = PRIZES[prize.kind];
    if (prize.x + r > left && prize.x - r < right && prize.y + r > feet && prize.y - r < head) {
      game.prizePoints += points;
      events.push({ type: "prize", prize, points });
      return false;
    }
    return prize.x > run - 200;
  });
  game.obstacles = game.obstacles.filter((obstacle) => obstacle.x > run - 200);
  if (game.tick >= game.safeUntil) {
    const hit = game.obstacles.find(({ kind, x }) => x < right && x + OBSTACLES[kind].w > left && feet < OBSTACLES[kind].h);
    if (hit) {
      game.hearts -= 1;
      game.safeUntil = game.tick + SAFE_TICKS;
      events.push({ type: "hit", obstacle: hit });
    }
  }

  game.score = Math.floor(run / 60) + game.prizePoints;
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

module.exports = { TICKS_PER_SECOND, MAX_TICKS, HEARTS, SAFE_TICKS, VIEW, RUNNER, OBSTACLES, PRIZES, createGame, step, replay, isPressList };
