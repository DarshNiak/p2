import { beforeAll, describe, expect, test } from 'vitest';
import { testYard } from '../src/sim/room';
import { Btn, Sim, initPhysics } from '../src/sim/sim';
import { Pilot } from './pilot';
import { solveSolo } from './solve';

beforeAll(initPhysics);

/** Put robots at the given spots, holding on, with cables laid between them. */
function place(sim: Sim, spots: [number, number][]) {
  spots.forEach(([x, y], i) => {
    const b = sim.body(sim.s.robots[i]!.body);
    b.setTranslation({ x, y }, true);
    b.setLinvel({ x: 0, y: 0 }, true);
  });
  for (const c of sim.s.cables) {
    const a = sim.robotPos(c.ends[0]), b = sim.robotPos(c.ends[1]);
    c.beads.forEach((h, i) => {
      const t = i / (c.beads.length - 1);
      sim.body(h).setTranslation({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, true);
      sim.body(h).setLinvel({ x: 0, y: 0 }, true);
    });
  }
}

describe('playability', () => {
  test('one person can finish the room by swapping between two robots', () => {
    const p = new Pilot(new Sim(testYard, 2));
    solveSolo(p);
    expect(p.sim.s.opened).toBe(true);
    expect(p.sim.s.checkpoint).toBe(true);
    expect(p.sim.s.wonAt).toBeGreaterThan(0);
  });

  // Robot 0 stands at the socket and the last robot at the source.
  const lines: Record<number, [number, number][]> = {
    2: [[20.6, 5.45], [17.4, 5.45]],
    3: [[20.6, 5.45], [16.4, 5.45], [12.2, 7.5]],
    4: [[20.6, 5.45], [16.4, 5.45], [11.4, 7.5], [6.2, 5.45]],
    5: [[20.6, 5.45], [16.4, 5.45], [11.9, 7.5], [7.6, 5.45], [3.2, 5.45]],
    6: [[20.6, 5.45], [17, 5.45], [13.6, 7.5], [9.9, 7.5], [5.8, 5.45], [1.6, 5.45]],
  };
  for (const n of [2, 3, 4, 5, 6]) {
    test(`${n} robots can bridge the circuit, and ${n - 1} cannot`, () => {
      const sim = new Sim(testYard, n);
      place(sim, lines[n]!);
      for (let t = 0; t < 180 && !sim.s.opened; t++) sim.step(Array(n).fill(Btn.Grab));
      expect(sim.s.opened).toBe(true);
      const src = sim.source, snk = testYard.socket;
      const gap = Math.sqrt((src.x - snk.x) ** 2 + (src.y - snk.y) ** 2) - 2 * 0.95;
      // One robot fewer means one cable fewer, even stretched as far as a runner can pull it.
      expect(gap).toBeGreaterThan((n - 2) * sim.cableLength * 1.07);
      sim.free();
    });
  }
});

describe('rules', () => {
  test('a crew that falls in together reboots with its cables', () => {
    const sim = new Sim(testYard, 3);
    place(sim, [[13, 0.6], [12, 0.6], [11, 0.6]]);
    for (let t = 0; t < 240; t++) sim.step([0, 0, 0]);
    for (let i = 0; i < 3; i++) expect(sim.robotPos(i).x).toBeLessThan(8.5);
    expect(sim.s.cables.map((c) => c.ends)).toEqual([[0, 1], [1, 2]]);
  });

  test('a crew with someone still up is not rebooted, so it can be rescued', () => {
    const sim = new Sim(testYard, 2);
    place(sim, [[9.3, 1], [7.6, 5.45]]);
    for (let t = 0; t < 300; t++) sim.step([0, Btn.Grab]);
    expect(sim.s.robots[0]!.shorted).toBeGreaterThan(0);
    expect(sim.robotPos(0).y).toBeLessThan(2);
    for (let t = 0; t < 200; t++) sim.step([t % 8 < 4 ? Btn.Left | Btn.Jump : Btn.Left, Btn.Grab | Btn.Reel]);
    expect(sim.robotPos(0).y).toBeGreaterThan(5.3);
  });

  test('unplugging frees a robot and plugging in again reconnects it', () => {
    const sim = new Sim(testYard, 2);
    for (let t = 0; t < 30; t++) sim.step([0, 0]);
    sim.step([Btn.Plug, 0]);
    expect(sim.s.cables[0]!.ends).toEqual([-1, 1]);
    for (let t = 0; t < 20; t++) sim.step([0, 0]);
    sim.step([Btn.Plug, 0]);
    expect(sim.s.cables[0]!.ends).toEqual([0, 1]);
  });
});
