// Race planning. The finishing order is drawn fairly at the start (every fish
// has the same chance), then each fish gets a progress curve that ends on its
// finishing time while overtaking along the way, so the race looks close.

const rand = (a, b) => a + (b - a) * Math.random();

/**
 * @param {number} count number of fish
 * @returns {{order:number[], plans:{T:number, a:number[]}[]}}
 *   order[k] = index of the fish finishing in place k (0 = winner)
 */
export function planRace(count = 4) {
  const order = [...Array(count).keys()];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const plans = new Array(count);
  let T = rand(26.5, 27.5);
  order.forEach((fishIndex, place) => {
    if (place > 0) T += rand(0.25, 0.8); // close finish
    // wave amplitudes; |a1|π + |a2|2π + |a3|3π < 0.9 keeps the fish always moving forward
    // kept small so the four fish stay close together on screen
    let a1 = rand(0.02, 0.045) * (Math.random() < 0.5 ? -1 : 1);
    // the winner often comes from behind, the last one often led early
    if (place === 0 && Math.random() < 0.65) a1 = -Math.abs(a1);
    if (place === count - 1 && Math.random() < 0.65) a1 = Math.abs(a1);
    const a2 = rand(-0.022, 0.022);
    const a3 = rand(-0.01, 0.01);
    plans[fishIndex] = { T, a: [a1, a2, a3], phase: Math.random() * 6 };
  });
  return { order, plans };
}

const RAMP = 0.9; // seconds to get up to speed
const warp = (t) => t - RAMP * (1 - Math.exp(-t / RAMP));

/** Fraction of the course done (0..1, may exceed 1 slightly after the finish). */
export function progressAt(plan, t) {
  if (t <= 0) return 0;
  if (t >= plan.T) return 1;
  const u = warp(t) / warp(plan.T);
  const [a1, a2, a3] = plan.a;
  return u + a1 * Math.sin(Math.PI * u) + a2 * Math.sin(2 * Math.PI * u) + a3 * Math.sin(3 * Math.PI * u);
}
