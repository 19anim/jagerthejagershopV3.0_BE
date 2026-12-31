// GENERATED from src/utils/lion/engine.js in the web repository by scripts/sync-game-engine.mjs. Do not edit.

// The rules of "Lân lên Mai Hoa Thung", with no drawing in it. The backend runs a copy of this file
// (src/game/lion.js there) to recompute the score from what the player touched, so both must give the
// same result: whole numbers only, no Math.random. After a change here, run
// `node scripts/sync-game-engine.mjs` and update the expected climbs in both repositories.
// Lengths are millimetres, times are ticks.

const TICKS_PER_SECOND = 60;
const LIVES = 3;
const JUMPS = 48;
const STAGES = [0, 10, 22, 34]; // the jump each stage starts with
const MIN_JUMP = 1200;
const MAX_JUMP = 6200;
const STRETCH = 600; // how much further a stretch in the air carries
const PERFECT = 150;
const EDGE = 280; // this far beyond the rim the lion still gets its claws on it
const CLIMB_TAPS = 3;
const CLIMB_TICKS = 78;
const FALL_TICKS = 62;
const TAP_TICKS = 6; // let go sooner than this and it was a tap, not a jump
const PARTY_AT = 14;
const PARTY_JUMPS = 6;
const MAX_TICKS = 4 * 60 * TICKS_PER_SECOND;
// What the player does in one tick. A press says which half of the screen it was on.
const NOTHING = 0;
const LEFT = 1;
const RIGHT = 2;
const UP = 3;

const STAGE_RULES = [
  { pace: 72, radius: 620, sink: 0, drift: 0 },
  { pace: 82, radius: 550, sink: 180, drift: 0 },
  { pace: 90, radius: 500, sink: 0, drift: 680 },
  { pace: 104, radius: 460, sink: 105, drift: 420 },
];
const STRETCH_TICKS = 5;
const BITE = 9; // ticks before or after the envelope
const POINTS = { land: 10, perfect: 20, step: 3, steps: 8, envelope: 15, gold: 40, climb: 5, top: 200, life: 50 };

// mulberry32
const nextRandom = (game) => {
  game.random = (game.random + 0x6d2b79f5) | 0;
  let t = game.random;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return (t ^ (t >>> 14)) >>> 0;
};
const pick = (game, n) => nextRandom(game) % n;

const stageOf = (jump) => STAGES.filter((from) => jump >= from).length - 1;

// Every jump leads to one post, or to a choice of two at the same distance.
const buildCourse = (game) => {
  const course = [];
  for (let i = 0; i < JUMPS; i += 1) {
    const stage = stageOf(i), rules = STAGE_RULES[stage], within = i - STAGES[stage];
    const isTop = i === JUMPS - 1;
    // The first post of a stage is near, to show its new rule in the plainest way.
    const gap = i === 0 ? 2600 : 2300 + pick(game, within === 0 ? 900 : 2500 + stage * 150);
    const post = (hard) => ({
      radius: isTop ? 900 : rules.radius - (hard ? 130 : 0) - (within > 4 ? 30 : 0),
      sink: isTop || (stage === 1 && within > 0 && pick(game, 3) === 0) ? 0 : rules.sink,
      drift: !rules.drift || isTop || (stage === 3 && pick(game, 3) > 0) ? 0 : rules.drift - 120 + pick(game, 240),
      period: 150 + pick(game, 60),
      phase: pick(game, 200),
      envelope: hard ? 2 : 0,
    });
    const isFork = within === 3 || within === 7;
    const posts = isFork ? [post(false), post(true)] : [post(false)];
    if (isFork && pick(game, 2)) posts.reverse();
    if (!isFork && !isTop && i > 1 && pick(game, 100) < 48) posts[0].envelope = 1;
    course.push({ gap, posts, stage });
  }
  return course;
};

const createClimb = (seed) => {
  const game = {
    random: seed | 0,
    tick: 0,
    mode: "stand", // stand, charge, fly, hang, fall
    since: 0, // the tick this mode began
    jump: 0, // the jump to make next, and so how many posts are behind
    on: null, // the post being stood on, null for the ground before the first
    standFrom: 0,
    side: 0, // the post aimed at
    flight: null, // { reach, ticks, stretched, bitten, off }
    taps: 0,
    lives: LIVES,
    score: 0,
    combo: 0,
    bestCombo: 0,
    perfects: 0,
    envelopes: 0,
    drum: 0, // towards the party
    party: 0, // jumps left in it
    over: false,
    ending: "", // top, fell, time
  };
  game.course = buildCourse(game);
  return game;
};

// How far a post stands from its place just now, along the way of the jump.
const driftAt = ({ drift, period, phase }, tick) => {
  if (!drift) return 0;
  const at = (tick + phase) % (period * 2);
  const up = at < period ? at : period * 2 - at; // 0 to period and back
  return Math.trunc((drift * (2 * up - period)) / period);
};

const paceOf = (game) => STAGE_RULES[game.course[game.jump].stage].pace;

// Where a jump would land if let go now. At the end of its range it comes back.
const reachAt = (game, tick) => {
  const range = MAX_JUMP - MIN_JUMP;
  const at = ((tick - game.since) * paceOf(game)) % (range * 2);
  return MIN_JUMP + (at < range ? at : range * 2 - at);
};

const flightTicks = (reach) => 25 + Math.trunc(reach / 330);
const targetOf = (game) => {
  const { posts } = game.course[game.jump];
  return posts[Math.min(game.side, posts.length - 1)];
};
// The envelope hangs half way; this is when the lion passes it.
const envelopeTick = (game) => {
  const { gap } = game.course[game.jump];
  return Math.trunc((flightTicks(game.flight.reach) * gap) / (2 * game.flight.reach));
};
const sinkLeft = (game) => (game.on?.sink ? game.on.sink - (game.tick - game.standFrom) : 0);

const enter = (game, mode) => {
  game.mode = mode;
  game.since = game.tick;
};

const end = (game, ending, events) => {
  game.over = true;
  game.ending = ending;
  events.push({ type: "over", ending });
};

const earn = (game, points, events, about) => {
  const total = points * (game.party ? 2 : 1);
  game.score += total;
  events.push({ type: "points", points: total, about });
};

const beatDrum = (game, by, events) => {
  if (game.party) return;
  game.drum = Math.min(PARTY_AT, game.drum + by);
  if (game.drum < PARTY_AT) return;
  game.drum = 0;
  game.party = PARTY_JUMPS + 1; // the jump being made does not count
  events.push({ type: "party" });
};

const arrive = (game, events) => {
  game.on = targetOf(game);
  game.jump += 1;
  game.standFrom = game.tick;
  game.flight = null;
  enter(game, "stand");
  if (game.party) {
    game.party -= 1;
    if (!game.party) events.push({ type: "partyOver" });
  }
  if (game.jump === JUMPS) {
    earn(game, POINTS.top + game.lives * POINTS.life, events, "top");
    end(game, "top", events);
  } else if (STAGES.includes(game.jump)) events.push({ type: "stage", stage: stageOf(game.jump) });
};

const loseCombo = (game) => {
  game.combo = 0;
  game.drum = 0;
};

const fall = (game, events) => {
  loseCombo(game);
  game.lives -= 1;
  game.party = 0;
  enter(game, "fall");
  events.push({ type: "fall", lives: game.lives });
};

const land = (game, events) => {
  const { flight } = game;
  const post = targetOf(game);
  const off = flight.reach + (flight.stretched ? STRETCH : 0) - game.course[game.jump].gap - driftAt(post, game.tick);
  flight.off = off;
  const miss = Math.abs(off);
  if (miss <= post.radius) {
    const isPerfect = miss <= PERFECT || game.party > 0;
    if (isPerfect) {
      earn(game, POINTS.perfect + Math.min(game.combo, POINTS.steps) * POINTS.step, events, "perfect");
      game.combo += 1;
      game.bestCombo = Math.max(game.bestCombo, game.combo);
      game.perfects += 1;
    } else {
      game.combo = 0;
      earn(game, POINTS.land, events, "land");
    }
    events.push({ type: "land", isPerfect, combo: game.combo, off });
    beatDrum(game, isPerfect ? 2 : 1, events);
    arrive(game, events);
  } else if (miss <= post.radius + EDGE) {
    game.taps = 0;
    enter(game, "hang");
    events.push({ type: "hang" });
  } else fall(game, events);
};

const takeOff = (game, events) => {
  const reach = reachAt(game, game.tick);
  game.flight = { reach, ticks: flightTicks(reach), stretched: false, bitten: 0, off: 0 };
  enter(game, "fly");
  events.push({ type: "jump" });
};

const stretch = (game, events) => {
  const { flight } = game;
  const { envelope } = targetOf(game);
  flight.stretched = true;
  flight.ticks += STRETCH_TICKS;
  events.push({ type: "stretch" });
  if (!envelope || Math.abs(game.tick - game.since - envelopeTick(game)) > BITE) return;
  const isGold = envelope === 2;
  flight.bitten = envelope;
  game.envelopes += isGold ? 3 : 1;
  events.push({ type: "bite", isGold });
  earn(game, isGold ? POINTS.gold : POINTS.envelope, events, "envelope");
  beatDrum(game, 2, events);
};

// One sixtieth of a second. Returns what happened, for sounds and pictures.
const step = (game, input = NOTHING) => {
  if (game.over) return [];
  const events = [];
  game.tick += 1;
  const isDown = input === LEFT || input === RIGHT;
  const passed = game.tick - game.since;

  if (game.mode === "stand" && isDown) {
    game.side = input === RIGHT ? 1 : 0;
    enter(game, "charge");
    events.push({ type: "charge" });
  } else if (game.mode === "charge" && input === UP) {
    if (passed < TAP_TICKS) {
      enter(game, "stand");
      events.push({ type: "tap" });
    } else takeOff(game, events);
  } else if (game.mode === "fly") {
    if (isDown && !game.flight.stretched && passed < game.flight.ticks - 2) stretch(game, events);
    if (passed >= game.flight.ticks) land(game, events);
  } else if (game.mode === "hang") {
    if (isDown) {
      game.taps += 1;
      events.push({ type: "grab", taps: game.taps });
    }
    if (game.taps === CLIMB_TAPS) {
      loseCombo(game);
      earn(game, POINTS.climb, events, "climb");
      events.push({ type: "climb" });
      arrive(game, events);
    } else if (passed >= CLIMB_TICKS) fall(game, events);
  } else if (game.mode === "fall" && passed >= FALL_TICKS) {
    if (game.lives === 0) end(game, "fell", events);
    else {
      // Back on the post it was jumping to, so nobody is stuck in one place.
      if (game.flight) arrive(game, events);
      else {
        game.standFrom = game.tick;
        enter(game, "stand");
      }
      events.push({ type: "back" });
    }
  }

  const isStanding = game.mode === "stand" || game.mode === "charge";
  if (!game.over && isStanding && game.on?.sink && sinkLeft(game) <= 0) fall(game, events);
  if (!game.over && game.tick >= MAX_TICKS) end(game, "time", events);
  return events;
};

// One touch as a whole number, so a climb is a rising list of them.
const packInput = (tick, input) => tick * 4 + input;

// Plays a whole climb from its seed and what the player touched.
const replay = (seed, presses) => {
  const game = createClimb(seed);
  let next = 0;
  while (!game.over) {
    const isNow = next < presses.length && presses[next] >> 2 === game.tick + 1;
    step(game, isNow ? presses[next] & 3 : NOTHING);
    if (isNow) next += 1;
  }
  return { score: game.score, ticks: game.tick };
};

// One touch at most in a tick, in order, or the replay would mean nothing.
const isPressList = (presses) =>
  Array.isArray(presses) &&
  presses.length <= 2000 &&
  presses.every((press, i) => Number.isInteger(press) && press > 0 && press <= MAX_TICKS * 4 + UP && (press & 3) !== NOTHING && press >> 2 > (i ? presses[i - 1] >> 2 : 0));

// Everybody climbs the same course on the same day (Vietnamese time), so that scores can be compared.
const dayOf = (now = Date.now()) => Math.floor((now + 7 * 3600000) / 86400000);
const seedOfDay = (now = Date.now()) => Math.imul(dayOf(now), 0x9e3779b1) >>> 1;

module.exports = { TICKS_PER_SECOND, LIVES, JUMPS, STAGES, MIN_JUMP, MAX_JUMP, STRETCH, PERFECT, EDGE, CLIMB_TAPS, CLIMB_TICKS, FALL_TICKS, TAP_TICKS, PARTY_AT, PARTY_JUMPS, MAX_TICKS, NOTHING, LEFT, RIGHT, UP, stageOf, createClimb, driftAt, paceOf, reachAt, flightTicks, targetOf, envelopeTick, sinkLeft, step, packInput, replay, isPressList, dayOf, seedOfDay };
