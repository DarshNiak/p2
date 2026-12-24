import { Btn } from '../sim/sim';

const { Left, Right, Jump, Grab, Reel, Plug } = Btn;
const HOLDS = Grab | Reel;

type Device = 'keys1' | 'keys2' | `pad${number}`;

interface Player {
  device: Device;
  robot: number;
  /** Buttons physically down, and any tapped since the last step (so quick taps are never lost). */
  down: number;
  tapped: number;
  swap: boolean;
  /** Grab/reel still physically held from before a swap. Ignored until let go. */
  carry: number;
}

const KEYS: Record<string, [Device, number | 'swap']> = {
  KeyA: ['keys1', Left], KeyD: ['keys1', Right], KeyW: ['keys1', Jump], Space: ['keys1', Jump],
  KeyS: ['keys1', Grab], ShiftLeft: ['keys1', Grab], KeyE: ['keys1', Reel], KeyQ: ['keys1', Plug], Tab: ['keys1', 'swap'],
  ArrowLeft: ['keys2', Left], ArrowRight: ['keys2', Right], ArrowUp: ['keys2', Jump], ArrowDown: ['keys2', Grab],
  Period: ['keys2', Reel], ShiftRight: ['keys2', Reel], Comma: ['keys2', Plug], Slash: ['keys2', 'swap'], Enter: ['keys2', 'swap'],
};

/**
 * Turns keyboards, gamepads and touch buttons into one button byte per robot.
 * A robot nobody is driving keeps whatever grab/reel it was left with. That's what makes solo play work.
 */
export class Controls {
  players: Player[] = [];
  latch: number[] = [];
  enabled = false;
  onSwap: (robot: number) => void = () => {};
  onJoin: () => void = () => {};
  private robots = 2;
  private padPrev = new Map<number, number>();

  constructor() {
    addEventListener('keydown', (e) => {
      const map = KEYS[e.code];
      if (!map || !this.enabled) return;
      e.preventDefault();
      if (!e.repeat) this.press(map[0], map[1]);
    });
    addEventListener('keyup', (e) => {
      const map = KEYS[e.code];
      if (map && map[1] !== 'swap') this.release(map[0], map[1]);
    });
    // Keys released while the window is out of focus never send keyup.
    addEventListener('blur', () => { for (const p of this.players) p.down = 0; });
  }

  reset(robots: number) {
    this.robots = robots;
    this.latch = Array(robots).fill(0);
    this.players = this.players.slice(0, robots);
    this.players.forEach((p, i) => { p.robot = i; p.down = p.tapped = p.carry = 0; p.swap = false; });
  }

  press(device: Device, what: number | 'swap') {
    const p = this.ensure(device);
    if (!p) return;
    if (what === 'swap') { p.swap = true; return; }
    p.down |= what;
    p.tapped |= what;
  }

  release(device: Device, bit: number) {
    const p = this.players.find((q) => q.device === device);
    if (!p) return;
    p.down &= ~bit;
    p.carry &= ~bit;
  }

  /** Tap-on, tap-off version of a hold button, for touch screens. Stays with the robot after a swap. */
  toggle(device: Device, bit: number) {
    const p = this.ensure(device);
    if (p) this.latch[p.robot]! ^= bit;
  }

  /** Forget anything robot `i` was left holding, for example because it shorted out. */
  drop(i: number) { this.latch[i] = 0; }

  /** The player on this device, joining them if needed. Null when every robot is taken. */
  ensure(device: Device): Player | null {
    return this.players.find((q) => q.device === device) ?? this.join(device);
  }

  /** Take a player out. Their robot stays put and anyone can swap to it. */
  leave(i: number) { this.players.splice(i, 1); }

  private join(device: Device): Player | null {
    if (this.players.length >= this.robots) return null;
    const p: Player = { device, robot: this.freeRobot(-1)!, down: 0, tapped: 0, swap: false, carry: 0 };
    this.players.push(p);
    this.onJoin();
    return p;
  }

  private freeRobot(after: number): number | null {
    for (let k = 1; k <= this.robots; k++) {
      const r = (after + k + this.robots) % this.robots;
      if (!this.players.some((p) => p.robot === r)) return r;
    }
    return null;
  }

  private pollPads() {
    let pads: (Gamepad | null)[] = [];
    // Throws when the page is embedded somewhere that doesn't allow gamepads.
    try { pads = navigator.getGamepads?.() ?? []; } catch { return; }
    for (const g of pads) {
      if (!g) continue;
      const on = (...ids: number[]) => ids.some((i) => g.buttons[i]?.pressed);
      const x = g.axes[0] ?? 0;
      const now = (on(14) || x < -0.35 ? Left : 0) | (on(15) || x > 0.35 ? Right : 0) | (on(0) ? Jump : 0) |
        (on(2, 5, 7) ? Grab : 0) | (on(1, 6) ? Reel : 0) | (on(3) ? Plug : 0) | (on(4) ? 256 : 0);
      const was = this.padPrev.get(g.index) ?? 0;
      this.padPrev.set(g.index, now);
      const device: Device = `pad${g.index}`;
      for (const bit of [Left, Right, Jump, Grab, Reel, Plug]) {
        if (now & ~was & bit) this.press(device, bit);
        else if (was & ~now & bit) this.release(device, bit);
      }
      if (now & ~was & 256) this.press(device, 'swap');
    }
  }

  /** Buttons for every robot this step. */
  sample(): number[] {
    this.pollPads();
    const out = this.latch.slice();
    for (const p of this.players) {
      const fresh = p.tapped;
      const bits = (p.down | p.tapped) & ~p.carry;
      p.tapped = 0;
      // Pressing a button again, or jumping, takes back control of a held one.
      let kept = this.latch[p.robot]! & ~(fresh & HOLDS);
      if (fresh & Jump) kept &= ~Grab;
      this.latch[p.robot] = kept;
      out[p.robot] = bits | kept;
      if (p.swap) {
        p.swap = false;
        const next = this.freeRobot(p.robot);
        if (next !== null) {
          this.latch[p.robot] = out[p.robot]! & HOLDS;
          p.carry = p.down & HOLDS;
          p.robot = next;
          this.onSwap(next);
        }
      }
    }
    return out;
  }
}
