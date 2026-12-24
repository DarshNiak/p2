import { beforeAll, expect, test } from 'vitest';
import { testYard } from '../src/sim/room';
import { chaos } from '../src/sim/check';
import { Sim, initPhysics } from '../src/sim/sim';

/** A minute of button mashing must never push anything out of the room. One file per team size, so they run in parallel. */
export function chaosTest(robots: number) {
  beforeAll(initPhysics);
  test(`${robots} robots of chaos never break the physics`, () => {
    for (const seed of [1009, 5077, 90001]) {
      const sim = new Sim(testYard, robots);
      const input = chaos(robots, seed);
      for (let t = 0; t < 3600; t++) sim.step(input(t));
      const check = (what: string, p: { x: number; y: number }) =>
        expect(p.x > -0.2 && p.x < 32.2 && p.y > -0.2 && p.y < 18.2, `seed ${seed}: ${what} at ${p.x}, ${p.y}`).toBe(true);
      sim.s.robots.forEach((_, i) => check(`robot ${i}`, sim.robotPos(i)));
      sim.s.cables.forEach((c, k) => c.beads.forEach((h) => check(`cable ${k}`, sim.body(h).translation())));
      sim.free();
    }
  }, 30_000);
}
