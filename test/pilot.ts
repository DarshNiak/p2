import { Btn, Sim } from '../src/sim/sim';
import type { Point } from '../src/sim/room';

/**
 * Plays like one person: only one robot gets fresh input at a time. The others keep whatever
 * grab/reel they were holding, exactly like swapping in the real game.
 */
export class Pilot {
  held: number[];
  log: number[][] = [];
  marks: [string, number][] = [];
  constructor(public sim: Sim, public onStep?: () => void) { this.held = Array(sim.count).fill(0); }

  pos(i: number): Point { return this.sim.robotPos(i); }
  tick(i: number, bits: number) {
    const inputs = this.held.slice();
    inputs[i] = bits;
    this.sim.step(inputs);
    this.log.push(inputs);
    this.onStep?.();
  }
  /** Drive robot i until `done`, or fail with a readable message. */
  until(what: string, i: number, bits: () => number, done: () => boolean, seconds = 6) {
    for (let t = 0; t < seconds * 60; t++) {
      if (done()) { this.marks.push([what, this.sim.s.tick]); return; }
      this.tick(i, bits());
    }
    const where = this.sim.s.robots.map((_, k) => { const p = this.pos(k); return `${k}:(${p.x.toFixed(1)}, ${p.y.toFixed(1)})`; });
    throw new Error(`Pilot stuck on "${what}". Robots ${where.join(' ')}`);
  }
  wait(i: number, bits: number, seconds: number) { for (let t = 0; t < seconds * 60; t++) this.tick(i, bits); }
  walk(i: number, x: number, extra = 0) {
    this.until(`walk ${i} to ${x}`, i, () => (this.pos(i).x < x ? Btn.Right : Btn.Left) | extra, () => Math.abs(this.pos(i).x - x) < 0.25);
  }
}
