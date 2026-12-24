import { Btn } from '../src/sim/sim';
import type { Pilot } from './pilot';

const { Left, Right, Jump, Grab, Reel } = Btn;

/** Finishes the test yard with two robots, one input at a time. Proves solo play is possible. */
export function solveSolo(p: Pilot) {
  const { sim } = p;
  const s = sim.s;
  const holding = (i: number) => s.robots[i]!.grip !== null;
  const grounded = (i: number) => s.robots[i]!.grounded;
  const vx = (i: number) => sim.body(s.robots[i]!.body).linvel().x;
  const x = (i: number) => p.pos(i).x, y = (i: number) => p.pos(i).y;
  const mash = (t: number) => (t % 8 < 4 ? Jump : 0);
  const leap = (t: number) => (t % 40 < 32 ? Jump : 0);
  let t = 0;

  // 1. Robot 0 jumps out and grabs the beam.
  p.wait(0, 0, 0.5);
  p.walk(1, 6.6);
  p.until('run up', 0, () => Right, () => x(0) > 8.1);
  p.until('grab the beam', 0, () => Right | Jump | (x(0) > 11.2 ? Grab : 0), () => holding(0));
  p.held[0] = Grab;

  // 2. Robot 1 swings across underneath, pumping until it lands on the far side.
  p.until('swing across', 1, () => {
    t++;
    const hanging = !grounded(1);
    const go = hanging && vx(1) < 0 && x(1) < 14 ? Left : Right;
    const landing = x(1) > 15.8 && y(1) > 5.3;
    return go | (landing ? Grab : hanging && x(1) > 14 ? mash(t) : 0);
  }, () => holding(1) && x(1) > 15.8, 25);

  // 3. Robot 1 holds on and reels. Robot 0 lets go and hops up over the lip.
  p.held[1] = Grab | Reel;
  p.until('get hauled over', 0, () => { t++; return Right | (y(0) < 5.3 ? mash(t) : 0); }, () => x(0) > 16.4 && grounded(0), 10);
  p.held[0] = p.held[1] = 0;

  // 4. Bridge the circuit.
  p.walk(1, 16.8);
  p.until('charge the door', 0, () => (x(0) < 21.2 ? Right : 0), () => s.opened);

  // 5. Stack up to reach the ledge, then hoist the other one.
  p.until('door clears', 0, () => 0, () => s.open >= 1);
  p.until('base against the ledge', 0, () => Right, () => x(0) > 25.9);
  p.walk(1, 23.8);
  p.until('climb on top', 1, () => {
    const onTop = grounded(1) && y(1) > y(0) + 0.7;
    t++;
    if (y(1) > 7.7) return Right | Jump;
    if (onTop) return leap(t);
    return (x(1) < x(0) ? Right : Left) | leap(t);
  }, () => y(1) > 7.9 && x(1) > 26.6 && grounded(1), 12);
  p.until('brace on the ledge', 1, () => (x(1) < 27.1 ? Right : x(1) > 27.9 ? Left : 0) | (x(1) >= 27.1 && x(1) <= 27.9 ? Grab : 0), () => holding(1));
  p.held[1] = Grab | Reel;
  p.until('get hoisted', 0, () => { t++; return Right | mash(t); }, () => y(0) > 7.9 && x(0) > 26.6 && grounded(0), 10);
  p.held[1] = 0;
  p.walk(1, 29.5);
  p.until('exit', 0, () => (x(0) < 28.3 ? Right : 0), () => s.wonAt >= 0);
}
