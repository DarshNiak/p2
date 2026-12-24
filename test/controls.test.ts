import { beforeEach, expect, test, vi } from 'vitest';
import { Btn } from '../src/sim/sim';
import { Controls } from '../src/input/controls';

const { Right, Jump, Grab, Reel } = Btn;
let c: Controls;

beforeEach(() => {
  vi.stubGlobal('addEventListener', () => {});
  vi.stubGlobal('navigator', {});
  c = new Controls();
  c.reset(2);
});

test('a robot keeps holding after you swap away, and the new one does not copy it', () => {
  c.press('keys1', Grab);
  c.press('keys1', Reel);
  c.press('keys1', 'swap');
  c.sample();
  expect(c.sample()).toEqual([Grab | Reel, 0]);
  c.release('keys1', Grab);
  c.release('keys1', Reel);
  c.press('keys1', Right);
  expect(c.sample()).toEqual([Grab | Reel, Right]);
});

test('coming back, a fresh tap lets go', () => {
  c.press('keys1', Grab);
  c.press('keys1', 'swap');
  c.sample();
  c.release('keys1', Grab);
  c.press('keys1', 'swap');
  c.sample();
  expect(c.sample()).toEqual([Grab, 0]);
  c.press('keys1', Grab);
  c.sample();
  c.release('keys1', Grab);
  expect(c.sample()).toEqual([0, 0]);
});

test('jumping lets go of a kept grab but keeps reeling', () => {
  c.press('keys1', Grab);
  c.press('keys1', Reel);
  c.press('keys1', 'swap');
  c.sample();
  c.release('keys1', Grab);
  c.release('keys1', Reel);
  c.press('keys1', 'swap');
  c.sample();
  c.press('keys1', Jump);
  expect(c.sample()).toEqual([Jump | Reel, 0]);
});

test('a tap between two steps still counts', () => {
  c.press('keys1', Jump);
  c.release('keys1', Jump);
  expect(c.sample()).toEqual([Jump, 0]);
  expect(c.sample()).toEqual([0, 0]);
});

test('a second device joins as the next robot, and nobody can take a taken one', () => {
  c.press('keys1', Right);
  c.press('keys2', Jump);
  expect(c.sample()).toEqual([Right, Jump]);
  c.press('keys1', 'swap');
  c.sample();
  expect(c.players.map((p) => p.robot)).toEqual([0, 1]);
  c.press('pad0', Jump);
  expect(c.players).toHaveLength(2);
});

test('touch: Grab stays on through a swap without a finger on it, and jumping lets go', () => {
  c.toggle('keys1', Grab);
  expect(c.sample()).toEqual([Grab, 0]);
  c.press('keys1', 'swap');
  c.sample();
  expect(c.sample()).toEqual([Grab, 0]);
  c.press('keys1', 'swap');
  c.sample();
  c.press('keys1', Jump);
  expect(c.sample()).toEqual([Jump, 0]);
});

test('touch: a second tap switches it off, and a shorted robot forgets it', () => {
  c.toggle('keys1', Reel);
  c.toggle('keys1', Reel);
  expect(c.sample()).toEqual([0, 0]);
  c.toggle('keys1', Reel);
  c.drop(0);
  expect(c.sample()).toEqual([0, 0]);
});
