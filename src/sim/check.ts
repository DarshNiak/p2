import { testYard } from './room';
import { Btn, STEP, Sim } from './sim';

/**
 * The sync check. It runs the same scripted 30 seconds of six-robot chaos everywhere and
 * fingerprints the result. If a browser disagrees with GOLDEN, online play would drift apart on it.
 * Update GOLDEN (npm test prints the new value) whenever the simulation changes on purpose.
 */
export const GOLDEN = '78e26d86';
export const CHECK_STEPS = 1800;

/** Button mashing from a small integer generator, so it needs no Math.random. */
export function chaos(robots: number, seed = 7) {
  let r = seed;
  const next = () => (r = (Math.imul(r, 1103515245) + 12345) & 0x7fffffff) >>> 8;
  const held: number[] = Array(robots).fill(0);
  return (tick: number) => {
    for (let i = 0; i < robots; i++) {
      if ((tick + i * 7) % 24 !== 0) continue;
      const n = next();
      held[i] = (n % 10 < 6 ? Btn.Right : n % 10 < 9 ? Btn.Left : 0) | (n & 64 ? Btn.Jump : 0) |
        ((n >> 7) % 3 === 0 ? Btn.Grab : 0) | ((n >> 10) % 4 === 0 ? Btn.Reel : 0) | ((n >> 13) % 12 === 0 ? Btn.Plug : 0);
    }
    return held;
  };
}

export function runCheck(): { hash: string; ok: boolean; msPerStep: number } {
  const sim = new Sim(testYard, 6);
  const input = chaos(6);
  const start = performance.now();
  for (let t = 0; t < CHECK_STEPS; t++) sim.step(input(t));
  const msPerStep = (performance.now() - start) / CHECK_STEPS;
  const hash = sim.hash();
  sim.free();
  return { hash, ok: hash === GOLDEN, msPerStep };
}

/** Share of a 60 Hz frame the physics needs. */
export const frameShare = (ms: number) => ms / (STEP * 1000);
