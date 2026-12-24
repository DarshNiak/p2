import { beforeAll, describe, expect, test } from 'vitest';
import { testYard } from '../src/sim/room';
import { CHECK_STEPS, GOLDEN, chaos, runCheck } from '../src/sim/check';
import { Sim, cosSin, initPhysics } from '../src/sim/sim';

beforeAll(initPhysics);

describe('sync', () => {
  test('every machine gets the same result', () => {
    const a = runCheck();
    expect(runCheck().hash).toBe(a.hash);
    expect(a.hash, `simulation changed: set GOLDEN to '${a.hash}'`).toBe(GOLDEN);
  });

  test('a snapshot resumes bit for bit', () => {
    const a = new Sim(testYard, 6);
    const input = chaos(6, 99);
    for (let t = 0; t < 700; t++) a.step(input(t));
    const b = new Sim(testYard, 6);
    b.restore(a.snapshot());
    expect(b.hash()).toBe(a.hash());
    for (let t = 700; t < CHECK_STEPS; t++) {
      const held = input(t);
      a.step(held);
      b.step(held);
    }
    expect(b.hash()).toBe(a.hash());
  });

  test('exact-arithmetic sine and cosine are accurate', () => {
    for (let a = -3.2; a < 3.2; a += 0.01) {
      const [c, s] = cosSin(a);
      expect(Math.abs(c - Math.cos(a))).toBeLessThan(1e-9);
      expect(Math.abs(s - Math.sin(a))).toBeLessThan(1e-9);
    }
  });
});
