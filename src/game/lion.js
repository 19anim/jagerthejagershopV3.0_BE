// GENERATED from src/utils/lion/engine.js in the web repository by scripts/sync-game-engine.mjs. Do not edit.

// The rules of "Lân lên Mai Hoa Thung", with no drawing in it. The backend runs a copy of this file
// (src/game/lion.js there) to recompute the score from what the player touched, so both must give the
// same result: whole numbers only, no Math.random. After a change here, run
// `node scripts/sync-game-engine.mjs` and update the expected climbs in both repositories.
// Lengths are millimetres, times are ticks.

const RULES = 1; // goes up with every change that gives an old climb another score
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
// The bunch of luck at the top: soft beats that only give the time, then the ones to tap on.
const BEAT = 48;
const LEAD_BEATS = 3;
const PLUCKS = 3;
const PLUCK_GOOD = 5; // ticks before or after the beat
const PLUCK_OK = 12;
const PLUCK_TICKS = BEAT * (LEAD_BEATS + PLUCKS) + 30;
const MAX_TICKS = 4 * 60 * TICKS_PER_SECOND;
// What the player does in one tick. A press says which half of the screen it was on.
const NOTHING = 0;
const LEFT = 1;
const RIGHT = 2;
const UP = 3;

// `every` and `busy`: how often something crosses the way, and for how many ticks it is in it. These keep
// out of step with the ring, so that the way is clear at the third time at the latest.
const STAGE_RULES = [
  { pace: 72, radius: 620, sink: 0, drift: 0 },
  { pace: 82, radius: 550, sink: 180, drift: 0, every: 84, busy: 32 },
  { pace: 90, radius: 500, sink: 0, drift: 680, every: 122, busy: 36 },
  { pace: 104, radius: 460, sink: 105, drift: 420, every: 114, busy: 40 },
];
const STRETCH_TICKS = 5;
const BITE = 9; // ticks before or after the envelope
const POINTS = { land: 10, perfect: 20, step: 3, steps: 8, envelope: 15, gold: 40, climb: 5, dodge: 10, guest: 30, top: 200, life: 50, pluck: 30, pluckGood: 50, bunch: 50 };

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
  let slots;
  for (let i = 0; i < JUMPS; i += 1) {
    const stage = stageOf(i), rules = STAGE_RULES[stage], within = i - STAGES[stage];
    const isTop = i === JUMPS - 1;
    // Where something crosses the way, and where the earth god waits. The first stage is for learning.
    if (within === 0) slots = stage ? { hazards: [2, 5 + pick(game, 2), 9 + pick(game, 2)], guest: pick(game, 2) ? 4 : 8 } : { hazards: [], guest: 8 };
    const isHazard = slots.hazards.includes(within), isGuest = within === slots.guest;
    // The first post of a stage is near, to show its new rule in the plainest way.
    const gap = i === 0 ? 2600 : 2300 + pick(game, within === 0 ? 900 : 2500 + stage * 150);
    const post = (hard) => ({
      radius: isTop ? 900 : rules.radius - (hard ? 130 : 0) - (isGuest && stage ? 70 : 0) - (within > 4 ? 30 : 0),
      sink: isTop || (stage === 1 && within > 0 && pick(game, 3) === 0) ? 0 : rules.sink,
      drift: !rules.drift || isTop || (stage === 3 && pick(game, 3) > 0) ? 0 : rules.drift - 120 + pick(game, 240),
      period: 150 + pick(game, 60),
      phase: pick(game, 200),
      envelope: hard ? 2 : 0,
      guest: isGuest,
    });
    const isFork = within === 3 || within === 7;
    const posts = isFork ? [post(false), post(true)] : [post(false)];
    if (isFork && pick(game, 2)) posts.reverse();
    if (!isFork && !isTop && !isHazard && !isGuest && i > 1 && pick(game, 100) < 48) posts[0].envelope = 1;
    if (isHazard) {
      // One hard thing at a time: the post ahead keeps still, and there is all the time to wait on this one.
      posts[0].drift = 0;
      course[i - 1].posts.forEach((before) => { before.sink = 0; });
    }
    course.push({ gap, posts, stage, hazard: isHazard ? { period: rules.every + pick(game, 10), phase: pick(game, 100), busy: rules.busy } : null });
  }
  return course;
};

const createClimb = (seed) => {
  const game = {
    random: seed | 0,
    tick: 0,
    mode: "stand", // stand, charge, fly, hang, fall, lift (saved from a fall), pluck (at the top)
    since: 0, // the tick this mode began
    jump: 0, // the jump to make next, and so how many posts are behind
    on: null, // the post being stood on, null for the ground before the first
    standFrom: 0,
    side: 0, // the post aimed at
    flight: null, // { reach, ticks, stretched, bitten, hit, off }
    taps: 0,
    lives: LIVES,
    score: 0,
    combo: 0,
    bestCombo: 0,
    perfects: 0,
    envelopes: 0,
    dodged: 0,
    guard: false, // the earth god comes along and saves the lion from one fall
    guests: 0,
    beat: -1, // the last beat that was tapped at the top
    plucks: 0,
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
const halfWay = (reach, gap) => Math.trunc((flightTicks(reach) * gap) / (2 * reach));
const envelopeTick = (game) => halfWay(game.flight.reach, game.course[game.jump].gap);
// Whether something is in the way, half way through the jump.
const isBlocked = ({ period, phase, busy }, tick) => (tick + phase) % period < busy;
/** Whether a jump let go of at `tick` would run into it. */
const wouldHit = (game, tick) => {
  const { gap, hazard } = game.course[game.jump], reach = reachAt(game, tick);
  return Boolean(hazard) && isBlocked(hazard, tick + halfWay(reach, gap));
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
    enter(game, "pluck");
  } else if (STAGES.includes(game.jump)) events.push({ type: "stage", stage: stageOf(game.jump) });
};

const loseCombo = (game) => {
  game.combo = 0;
  game.drum = 0;
};

const fall = (game, events) => {
  loseCombo(game);
  game.party = 0;
  if (game.guard) {
    game.guard = false;
    enter(game, "lift");
    events.push({ type: "saved" });
    return;
  }
  game.lives -= 1;
  enter(game, "fall");
  events.push({ type: "fall", lives: game.lives });
};

const meetGuest = (game, events) => {
  events.push({ type: "guest", isNew: !game.guard });
  game.guard = true;
  game.guests += 1;
  earn(game, POINTS.guest, events, "guest");
};

// Half way through a jump that something crosses.
const passHazard = (game, events) => {
  if (isBlocked(game.course[game.jump].hazard, game.tick)) {
    game.flight.hit = true;
    loseCombo(game);
    events.push({ type: "hit" });
  } else {
    game.dodged += 1;
    events.push({ type: "dodge" });
    earn(game, POINTS.dodge, events, "dodge");
  }
};

/** The beat a tap at `passed` belongs to, and how far off it was. The first one to tap on is 0. */
const beatAt = (passed) => {
  const n = Math.trunc((passed + BEAT / 2) / BEAT);
  return { beat: n - 1 - LEAD_BEATS, off: passed - n * BEAT };
};
const pluck = (game, passed, events) => {
  const { beat, off } = beatAt(passed);
  if (beat < 0 || beat >= PLUCKS || beat === game.beat) return;
  game.beat = beat;
  const isGood = Math.abs(off) <= PLUCK_GOOD, isHit = Math.abs(off) <= PLUCK_OK;
  events.push({ type: "pluck", isHit, isGood, beat });
  if (!isHit) return;
  game.plucks += 1;
  earn(game, isGood ? POINTS.pluckGood : POINTS.pluck, events, "pluck");
  if (game.plucks < PLUCKS) return;
  events.push({ type: "bunch" });
  earn(game, POINTS.bunch, events, "bunch");
};

const land = (game, events) => {
  const { flight } = game;
  const post = targetOf(game);
  const off = flight.reach + (flight.stretched ? STRETCH : 0) - game.course[game.jump].gap - driftAt(post, game.tick);
  flight.off = off;
  const miss = Math.abs(off);
  if (flight.hit && miss <= post.radius + EDGE) {
    // Knocked out of the air, it only just gets hold of the near rim.
    flight.off = -post.radius;
    game.taps = 0;
    enter(game, "hang");
    events.push({ type: "hang" });
  } else if (miss <= post.radius) {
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
    if (post.guest && isPerfect) meetGuest(game, events);
    arrive(game, events);
  } else if (miss <= post.radius + EDGE) {
    game.taps = 0;
    enter(game, "hang");
    events.push({ type: "hang" });
  } else fall(game, events);
};

const takeOff = (game, events) => {
  const reach = reachAt(game, game.tick);
  game.flight = { reach, ticks: flightTicks(reach), stretched: false, bitten: 0, hit: false, off: 0 };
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
    else if (game.course[game.jump].hazard && passed === envelopeTick(game)) passHazard(game, events);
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
  } else if (game.mode === "pluck") {
    if (passed % BEAT === 0 && passed <= BEAT * (LEAD_BEATS + PLUCKS)) events.push({ type: "beat", beat: passed / BEAT - 1 - LEAD_BEATS });
    if (isDown) pluck(game, passed, events);
    if (passed >= PLUCK_TICKS) end(game, "top", events);
  } else if ((game.mode === "fall" || game.mode === "lift") && passed >= FALL_TICKS) {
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
  if (!game.over && game.tick >= MAX_TICKS) end(game, game.jump === JUMPS ? "top" : "time", events);
  return events;
};

// One touch as a whole number, so a climb is a rising list of them.
const packInput = (tick, input) => tick * 4 + input;

// A climb that was made before, to be played again one tick at a time.
const createReplay = (seed, presses) => {
  const game = createClimb(seed);
  let next = 0;
  return {
    game,
    advance: () => {
      const isNow = next < presses.length && presses[next] >> 2 === game.tick + 1;
      const events = step(game, isNow ? presses[next] & 3 : NOTHING);
      if (isNow) next += 1;
      return events;
    },
  };
};

// Plays a whole climb from its seed and what the player touched.
const replay = (seed, presses) => {
  const { game, advance } = createReplay(seed, presses);
  while (!game.over) advance();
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

module.exports = { RULES, TICKS_PER_SECOND, LIVES, JUMPS, STAGES, MIN_JUMP, MAX_JUMP, STRETCH, PERFECT, EDGE, CLIMB_TAPS, CLIMB_TICKS, FALL_TICKS, TAP_TICKS, PARTY_AT, PARTY_JUMPS, BEAT, LEAD_BEATS, PLUCKS, PLUCK_GOOD, PLUCK_OK, PLUCK_TICKS, MAX_TICKS, NOTHING, LEFT, RIGHT, UP, stageOf, createClimb, driftAt, paceOf, reachAt, flightTicks, targetOf, envelopeTick, isBlocked, wouldHit, sinkLeft, beatAt, step, packInput, createReplay, replay, isPressList, dayOf, seedOfDay };
