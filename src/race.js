// Race model.
//
// Every fish has a hidden running style (fishdata.js):
//   nige   (逃げ)  sprints at the start and leads, trying to hold on to the end
//   sashi  (差し)  sits 2nd-3rd until late, then tries to take the lead just before the goal
//   oikomi (追込)  saves energy at the back until mid-race, then passes everyone at the end
//
// Without the player's help the race is fair: the finishing times are drawn
// so every fish has the same chance to win, whatever its style. The style only
// shapes how the race looks on the way there. The player's fish can then be
// helped once with the boost button; a boost given at the right moment for its
// style (the button sparkles) gains much more distance.

const rand = (a, b) => a + (b - a) * Math.random();

// shape of each style: progress = u + A * g(u), with g(0) = g(1) = 0, so every
// fish ends exactly on its finishing time. The amplitudes keep the speed positive.
const STYLE_SHAPE = {
  // ahead early: peak lead around a third of the race
  nige: { A: 0.09, g: (u) => 4 * u * (1 - u) * (1 - u), dg: (u) => 4 * (1 - u) * (1 - 3 * u) },
  // just behind the leaders, small late surge
  sashi: { A: 0.03, g: (u) => 4 * u * (1 - u) * (1 - u) - 6 * u * u * u * (1 - u), dg: (u) => 4 * (1 - u) * (1 - 3 * u) - 6 * (3 * u * u - 4 * u * u * u) },
  // behind until late, then fast
  oikomi: { A: 0.09, g: (u) => -4 * u * u * (1 - u), dg: (u) => -4 * (2 * u - 3 * u * u) },
};

/** When a boost matches each style (as a fraction of the race). */
export const SPURT_WINDOW = {
  nige: [0.0, 0.22],
  sashi: [0.78, 0.94],
  oikomi: [0.6, 0.84],
};

export const BOOST = {
  duration: 3.0, // seconds the spurt lasts
  // metres gained when the timing matches the style (tuned so each style wins
  // about 80% of the time with a well-timed boost; sashi's window is late, so
  // part of its spurt is cut short by the goal)
  good: { nige: 1.8, sashi: 3.0, oikomi: 2.4 },
  plain: 0.6, // metres gained otherwise
};

const RAMP = 0.9; // seconds to get up to speed
const warp = (t) => t - RAMP * (1 - Math.exp(-t / RAMP));

/**
 * @param {string[]} styles style of each fish
 * @returns {{T:number, style:string, w:number, phase:number}[]} plan of each fish
 */
export function planRace(styles) {
  const n = styles.length;
  const order = [...Array(n).keys()];
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const plans = new Array(n);
  let T = rand(26.5, 27.5);
  order.forEach((fish, place) => {
    if (place > 0) T += rand(0.3, 0.8); // close finish
    plans[fish] = {
      T,
      style: styles[fish],
      // a little extra wobble so two fish of the same style don't move in lockstep
      w: rand(-0.012, 0.012),
      phase: Math.random() * 6,
    };
  });
  return plans;
}

/** Fraction of the course done at time t without any boost (1 at t = T). */
export function baseProgress(plan, t) {
  if (t <= 0) return 0;
  if (t >= plan.T) return 1 + (t - plan.T) / plan.T; // keeps going after the line
  const u = warp(t) / warp(plan.T);
  const s = STYLE_SHAPE[plan.style];
  return u + s.A * s.g(u) + plan.w * Math.sin(2 * Math.PI * u);
}

/** Extra distance (in metres) from a boost started at tb, at time t. */
export function boostDistance(boost, t) {
  if (!boost) return 0;
  const x = (t - boost.t0) / BOOST.duration;
  if (x <= 0) return 0;
  if (x >= 1) return boost.gain;
  // integral of a bell-shaped speed bump: smooth start, smooth stop
  return boost.gain * x * x * x * (10 - 15 * x + 6 * x * x);
}

/** Is the boost timing right for this fish's style at time t? */
export function inSpurtWindow(plan, t) {
  if (t < 0) return false;
  const u = t / plan.T;
  const [a, b] = SPURT_WINDOW[plan.style];
  return u >= a && u <= b;
}
