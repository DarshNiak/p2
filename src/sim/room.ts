/** Room data. Units are metres, y points up, and the whole room fits one 32 x 18 screen. */

export interface Rect { x: number; y: number; w: number; h: number }
export interface Point { x: number; y: number }

export interface Room {
  name: string;
  width: number;
  height: number;
  /** Fixed blocks. Robots can only grab the metal ones. x/y is the bottom-left corner. */
  blocks: (Rect & { metal?: boolean })[];
  /** Fixed round pegs the cable can wrap around. */
  pegs: (Point & { r: number })[];
  /** Metal boxes that can be pushed, grabbed and dragged. x/y is the centre. */
  crates: (Point & { size: number; mass: number })[];
  /** Coolant that shorts robots out. */
  sump: Rect;
  /** Slides up into the wall once the circuit has been charged. */
  door: Rect;
  /** Power source position by robot count, so the gap always needs the whole team. */
  source: Record<number, Point>;
  socket: Point;
  spawn: Point;
  /** Used for reboots once every robot has stood in `checkpointZone`. */
  checkpoint: Point;
  checkpointZone: Rect;
  exit: Rect;
}

export const testYard: Room = {
  name: 'Test yard',
  width: 32,
  height: 18,
  blocks: [
    // Outer shell
    { x: -1, y: 0, w: 1, h: 18 },
    { x: 32, y: 0, w: 1, h: 18 },
    { x: -1, y: 18, w: 34, h: 1 },
    { x: -1, y: -1, w: 34, h: 1 },
    // Start platform, with a metal lip to brace against
    { x: 0, y: 0, w: 8.5, h: 5 },
    { x: 6.1, y: 4.4, w: 2.4, h: 0.6, metal: true },
    // Beam over the sump
    { x: 9.6, y: 8, w: 5.3, h: 0.7, metal: true },
    // Middle platform
    { x: 16, y: 0, w: 16, h: 5 },
    { x: 16, y: 4.4, w: 2.4, h: 0.6, metal: true },
    // Wall above the door
    { x: 21.9, y: 8, w: 1.2, h: 10 },
    // Exit ledge
    { x: 26.5, y: 5, w: 5.5, h: 2.6 },
    { x: 26.5, y: 7, w: 2.2, h: 0.6, metal: true },
  ],
  pegs: [{ x: 25, y: 9.55, r: 0.35 }],
  crates: [{ x: 3.2, y: 5.6, size: 1.2, mass: 2.2 }],
  sump: { x: 8.5, y: 0, w: 7.5, h: 1.5 },
  door: { x: 22.2, y: 5, w: 0.6, h: 3 },
  source: {
    2: { x: 16.7, y: 5.6 },
    3: { x: 11.8, y: 7.5 },
    4: { x: 5.4, y: 5.6 },
    5: { x: 2.4, y: 5.6 },
    6: { x: 1.2, y: 5.6 },
  },
  socket: { x: 21.4, y: 5.6 },
  spawn: { x: 7.7, y: 5.5 },
  checkpoint: { x: 21, y: 5.5 },
  checkpointZone: { x: 16, y: 5, w: 16, h: 13 },
  exit: { x: 27, y: 7.6, w: 5, h: 5 },
};
