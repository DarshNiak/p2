/**
 * The game simulation. It must produce identical results in every browser,
 * because online play will send only button presses. So in this folder:
 *   - no Math.random, Date, or trig (sin/cos/pow differ between browsers);
 *     + - * / and Math.sqrt are exact everywhere
 *   - one fixed time step
 *   - all state lives in the Rapier world or in `State`, so snapshots are complete
 */
import RAPIER from '@dimforge/rapier2d-deterministic-compat';
import type { Point, Rect, Room } from './room';

export const STEP = 1 / 60;
export const MIN_ROBOTS = 2;
export const MAX_ROBOTS = 6;

/** Button bits. One byte per robot per step is all that online play has to send. */
export const Btn = { Left: 1, Right: 2, Jump: 4, Grab: 8, Reel: 16, Plug: 32 } as const;

export const TUNE = {
  gravity: 24,
  robotHalf: 0.45,
  robotMass: 1,
  runSpeed: 7,
  groundForce: 52,
  /** An idle robot digs in less than a running one, so teammates can drag it along. */
  brakeForce: 32,
  airForce: 15,
  jumpSpeed: 11.6,
  hopSpeed: 9.8,
  hopCooldown: 48,
  coyote: 6,
  jumpBuffer: 6,
  grabReach: 0.32,
  plugReach: 1.4,
  maxSpeed: 26,
  /** Cable */
  links: 12,
  /** Bigger teams get shorter cables, so the circuit gap still needs everyone. */
  cableLength: { 2: 5, 3: 5, 4: 5, 5: 4.5, 6: 4 } as Record<number, number>,
  beadMass: 0.025,
  beadRadius: 0.1,
  stiffness: 1500,
  damping: 4,
  /** The cable can never stretch past this multiple of its full length. */
  hardLimit: 1.35,
  minReel: 0.22,
  reelIn: 1.1 / 60,
  reelOut: 1.3 / 60,
  /** Reeling stalls once the cable is stretched this far, which caps slingshot power. */
  maxStretch: 1.3,
  /** Circuit */
  terminalRadius: 0.95,
  chargeSteps: 60,
  rebootSteps: 110,
  exitSteps: 40,
} as const;

const G_WORLD = 1, G_ROBOT = 2, G_CABLE = 4;
const groups = (member: number, filter: number) => (member << 16) | filter;
const ROBOT_GROUPS = groups(G_ROBOT, G_WORLD | G_ROBOT);
/** A robot dangling from a cable passes through teammates, so nobody blocks a rescue at the lip. */
const GHOST_GROUPS = groups(G_ROBOT, G_WORLD);
const CABLE_GROUPS = groups(G_CABLE, G_WORLD);
const WORLD_GROUPS = groups(G_WORLD, G_WORLD | G_ROBOT | G_CABLE);

export interface Robot {
  body: number;
  collider: number;
  prev: number;
  face: 1 | -1;
  grounded: boolean;
  /** Hanging from a taut cable with nothing underfoot. */
  dangling: boolean;
  /** Passing through teammates: starts when dangling, ends on touching down or grabbing. */
  ghost: boolean;
  coyote: number;
  jumpBuf: number;
  jumping: boolean;
  hopCd: number;
  /** Joint handle while holding on to metal, and where the grip is. */
  grip: number | null;
  gripOn: number | null;
  gripLocal: Point | null;
  /** Set by jumping off a grip: grab must be released before it works again. */
  grabLock: boolean;
  shorted: number;
  /** Consecutive steps this robot's whole crew has been shorted. */
  down: number;
  crossed: boolean;
  /** Flight tracking for the "longest flight" stat. */
  takeoff: Point | null;
}

export interface Cable {
  /** Robot index at each end, or -1 for a loose plug. */
  ends: [number, number];
  beads: number[];
  springs: number[];
  plugs: [number | null, number | null];
  cap: number;
  reel: number;
  length: number;
  /** 0 = dead, 1 = touching the source, 2 = completing the circuit */
  power: 0 | 1 | 2;
  sunk: number;
}

interface State {
  tick: number;
  robots: Robot[];
  cables: Cable[];
  crates: { body: number; sunk: number }[];
  metal: number[];
  door: number;
  doorCollider: number;
  charge: number;
  open: number;
  opened: boolean;
  checkpoint: boolean;
  exitHold: number;
  wonAt: number;
  longest: number;
}

export type SimEvent =
  | { type: 'jump' | 'hop' | 'land' | 'grab' | 'release' | 'plug' | 'unplug' | 'short' | 'reboot'; robot: number; x: number; y: number }
  | { type: 'open' | 'win' | 'checkpoint' };

let ready: Promise<void> | null = null;
export function initPhysics(): Promise<void> {
  ready ??= RAPIER.init();
  return ready;
}

const inside = (p: Point, r: Rect) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
const dist = (a: Point, b: Point) => {
  const dx = a.x - b.x, dy = a.y - b.y;
  return Math.sqrt(dx * dx + dy * dy);
};
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const ORIGIN = { x: 0, y: 0 };

export class Sim {
  world: RAPIER.World;
  s: State;
  /** What happened during the last step, for sound and effects. Never read by the simulation. */
  events: SimEvent[] = [];
  readonly room: Room;
  readonly count: number;
  readonly cableLength: number;

  constructor(room: Room, count: number) {
    this.room = room;
    this.count = clamp(count, MIN_ROBOTS, MAX_ROBOTS);
    this.cableLength = TUNE.cableLength[this.count]!;
    this.world = new RAPIER.World({ x: 0, y: -TUNE.gravity });
    this.world.timestep = STEP;
    this.world.integrationParameters.numSolverIterations = 8;
    this.s = {
      tick: 0, robots: [], cables: [], crates: [], metal: [], door: 0, doorCollider: 0,
      charge: 0, open: 0, opened: false, checkpoint: false, exitHold: 0, wonAt: -1, longest: 0,
    };
    this.build();
  }

  // ---------------------------------------------------------------- queries

  body(handle: number): RAPIER.RigidBody { return this.world.getRigidBody(handle); }
  robotPos(i: number): Point { return this.body(this.s.robots[i]!.body).translation(); }
  get source(): Point { return this.room.source[this.count]!; }

  /** Cables plugged into robot `i`, as [cable index, which end]. */
  portsOf(i: number): [number, 0 | 1][] {
    const out: [number, 0 | 1][] = [];
    this.s.cables.forEach((c, k) => {
      if (c.ends[0] === i) out.push([k, 0]);
      if (c.ends[1] === i) out.push([k, 1]);
    });
    return out;
  }

  /** How far the cable is stretched past its current resting length, in metres. */
  stretch(c: Cable): number { return c.length - this.cableLength * c.reel; }

  gripPoint(i: number): Point | null {
    const r = this.s.robots[i]!;
    if (r.gripOn === null || !r.gripLocal) return null;
    const b = this.body(r.gripOn);
    const t = b.translation(), q = b.rotation();
    // Only used for drawing, so trig is fine here.
    const c = Math.cos(q), s = Math.sin(q);
    return { x: t.x + r.gripLocal.x * c - r.gripLocal.y * s, y: t.y + r.gripLocal.x * s + r.gripLocal.y * c };
  }

  /** The loose plug robot `i` would pick up, if any. */
  reachablePlug(i: number): [number, 0 | 1] | null {
    if (this.portsOf(i).length >= 2) return null;
    const p = this.robotPos(i);
    let best: [number, 0 | 1] | null = null;
    let bestD: number = TUNE.plugReach;
    this.s.cables.forEach((c, k) => {
      for (const e of [0, 1] as const) {
        if (c.ends[e] !== -1 || c.ends[1 - e] === i) continue;
        const d = dist(p, this.body(this.endBead(c, e)).translation());
        if (d < bestD) { bestD = d; best = [k, e]; }
      }
    });
    return best;
  }

  private endBead(c: Cable, e: 0 | 1): number { return c.beads[e === 0 ? 0 : c.beads.length - 1]!; }

  /** Group id per robot: robots joined by cables share one. */
  crews(): number[] {
    const id = this.s.robots.map((_, i) => i);
    for (let pass = 0; pass < this.count; pass++) {
      for (const c of this.s.cables) {
        const [a, b] = c.ends;
        if (a < 0 || b < 0) continue;
        const m = Math.min(id[a]!, id[b]!);
        id[a] = m; id[b] = m;
      }
    }
    return id;
  }

  // ---------------------------------------------------------------- building

  private build() {
    const { world, room, s } = this;
    const fixed = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    // Plain blocks go in first and metal plates sit on top of them, so a plate always wins.
    for (const b of room.blocks) {
      const col = world.createCollider(
        RAPIER.ColliderDesc.cuboid(b.w / 2, b.h / 2).setTranslation(b.x + b.w / 2, b.y + b.h / 2)
          .setFriction(0.5).setCollisionGroups(WORLD_GROUPS), fixed);
      if (b.metal) s.metal.push(col.handle);
    }
    for (const p of room.pegs) {
      world.createCollider(
        RAPIER.ColliderDesc.ball(p.r).setTranslation(p.x, p.y).setFriction(0.05).setCollisionGroups(WORLD_GROUPS), fixed);
    }
    for (const c of room.crates) {
      const b = world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic().setTranslation(c.x, c.y).setAngularDamping(0.6).setCcdEnabled(true));
      const col = world.createCollider(
        RAPIER.ColliderDesc.roundCuboid(c.size / 2 - 0.05, c.size / 2 - 0.05, 0.05)
          .setMass(c.mass).setFriction(0.5).setCollisionGroups(WORLD_GROUPS), b);
      s.metal.push(col.handle);
      s.crates.push({ body: b.handle, sunk: 0 });
    }
    const d = room.door;
    const door = world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(d.x + d.w / 2, d.y + d.h / 2));
    s.door = door.handle;
    s.doorCollider = world.createCollider(
      RAPIER.ColliderDesc.cuboid(d.w / 2, d.h / 2).setCollisionGroups(WORLD_GROUPS), door).handle;

    const h = TUNE.robotHalf;
    for (let i = 0; i < this.count; i++) {
      const p = this.spawnPoint(i);
      const b = world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic().setTranslation(p.x, p.y).lockRotations().setCcdEnabled(true).setCanSleep(false));
      const col = world.createCollider(
        RAPIER.ColliderDesc.roundCuboid(h - 0.12, h - 0.12, 0.12).setMass(TUNE.robotMass)
          .setFriction(0).setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
          .setCollisionGroups(ROBOT_GROUPS), b);
      s.robots.push({
        body: b.handle, collider: col.handle, prev: 0, face: 1, grounded: false, dangling: false, ghost: false, coyote: 0, jumpBuf: 0,
        jumping: false, hopCd: 0, grip: null, gripOn: null, gripLocal: null, grabLock: false,
        shorted: 0, down: 0, crossed: false, takeoff: null,
      });
    }
    for (let i = 0; i + 1 < this.count; i++) this.addCable(i, i + 1);
    // One step so spatial queries have something to look at on the first frame.
    world.step();
  }

  private spawnPoint(i: number): Point {
    const at = this.s.checkpoint ? this.room.checkpoint : this.room.spawn;
    const gap = this.s.checkpoint ? 0.95 : 1.2;
    return { x: at.x - i * gap, y: at.y };
  }

  private addCable(a: number, b: number) {
    const { world } = this;
    const pts = this.layout(this.spawnPoint(a), this.spawnPoint(b));
    const beads = pts.map((p, i) => {
      const end = i === 0 || i === pts.length - 1;
      const body = world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic().setTranslation(p.x, p.y).setLinearDamping(0.4).lockRotations()
          .setCcdEnabled(true).setCanSleep(false));
      world.createCollider(
        RAPIER.ColliderDesc.ball(end ? TUNE.beadRadius + 0.05 : TUNE.beadRadius).setMass(TUNE.beadMass)
          .setFriction(end ? 0.6 : 0.15).setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
          .setCollisionGroups(CABLE_GROUPS), body);
      return body.handle;
    });
    const seg = this.cableLength / TUNE.links;
    const springs: number[] = [];
    for (let i = 0; i < TUNE.links; i++) {
      springs.push(world.createImpulseJoint(
        RAPIER.JointData.spring(seg, TUNE.stiffness, TUNE.damping, ORIGIN, ORIGIN),
        this.body(beads[i]!), this.body(beads[i + 1]!), true).handle);
    }
    const c: Cable = {
      ends: [-1, -1], beads, springs, plugs: [null, null], cap: 0, reel: 1,
      length: this.cableLength, power: 0, sunk: 0,
    };
    c.cap = this.makeCap(c);
    this.s.cables.push(c);
    this.attach(c, 0, a);
    this.attach(c, 1, b);
  }

  /** Slack zigzag between two points, so a cable starts out untensioned. */
  private layout(a: Point, b: Point): Point[] {
    const n = TUNE.links, seg = this.cableLength / n;
    const dx = (b.x - a.x) / n, dy = (b.y - a.y) / n;
    const rise = Math.sqrt(Math.max(0, seg * seg - dx * dx - dy * dy));
    const pts: Point[] = [];
    for (let i = 0; i <= n; i++) pts.push({ x: a.x + dx * i, y: a.y + dy * i + (i % 2 ? rise : 0) });
    return pts;
  }

  // ---------------------------------------------------------------- cable ends

  private endBody(c: Cable, e: 0 | 1) {
    return this.body(c.ends[e] >= 0 ? this.s.robots[c.ends[e]]!.body : this.endBead(c, e));
  }

  private makeCap(c: Cable): number {
    return this.world.createImpulseJoint(
      RAPIER.JointData.rope(this.cableLength * TUNE.hardLimit, ORIGIN, ORIGIN),
      this.endBody(c, 0), this.endBody(c, 1), true).handle;
  }

  private dropJoint(handle: number) {
    const j = this.world.getImpulseJoint(handle);
    if (j) this.world.removeImpulseJoint(j, true);
  }

  private attach(c: Cable, e: 0 | 1, robot: number) {
    const bead = this.body(this.endBead(c, e));
    const rb = this.body(this.s.robots[robot]!.body);
    bead.setTranslation(rb.translation(), true);
    bead.setLinvel(rb.linvel(), true);
    // Turn collisions off through the groups. Disabling the collider would drop the bead's mass to zero,
    // which Rapier treats as immovable.
    bead.collider(0).setCollisionGroups(0);
    c.plugs[e] = this.world.createImpulseJoint(RAPIER.JointData.revolute(ORIGIN, ORIGIN), rb, bead, true).handle;
    c.ends[e] = robot;
    this.dropJoint(c.cap);
    c.cap = this.makeCap(c);
  }

  private detach(c: Cable, e: 0 | 1) {
    if (c.plugs[e] !== null) this.dropJoint(c.plugs[e]!);
    c.plugs[e] = null;
    c.ends[e] = -1;
    this.body(this.endBead(c, e)).collider(0).setCollisionGroups(CABLE_GROUPS);
    this.dropJoint(c.cap);
    c.cap = this.makeCap(c);
  }

  private togglePlug(i: number) {
    const p = this.robotPos(i);
    const near = this.reachablePlug(i);
    if (near) {
      this.attach(this.s.cables[near[0]]!, near[1], i);
      this.events.push({ type: 'plug', robot: i, x: p.x, y: p.y });
      return;
    }
    // Drop the cable that leads the way the robot is facing.
    const face = this.s.robots[i]!.face;
    let pick: [number, 0 | 1] | null = null;
    let best = -Infinity;
    for (const [k, e] of this.portsOf(i)) {
      const c = this.s.cables[k]!;
      const far = this.body(this.endBead(c, e === 0 ? 1 : 0)).translation();
      const score = (far.x - p.x) * face;
      if (score > best) { best = score; pick = [k, e]; }
    }
    if (!pick) return;
    this.detach(this.s.cables[pick[0]]!, pick[1]);
    this.events.push({ type: 'unplug', robot: i, x: p.x, y: p.y });
  }

  // ---------------------------------------------------------------- step

  step(inputs: ArrayLike<number>) {
    const { s, world } = this;
    this.events = [];
    s.tick++;
    for (let i = 0; i < this.count; i++) this.driveRobot(i, inputs[i] ?? 0);
    for (const c of s.cables) this.driveCable(c, inputs);
    this.driveDoor();
    world.step();
    this.measure();
    this.checkSump();
    this.checkCircuit();
    this.checkGoals();
  }

  private driveRobot(i: number, raw: number) {
    const { world } = this;
    const r = this.s.robots[i]!;
    const body = this.body(r.body);
    const input = r.shorted > 0 ? 0 : raw;
    const pressed = input & ~r.prev;
    r.prev = input;
    const pos = body.translation();
    const vel = body.linvel();

    // What are we standing on?
    const h = TUNE.robotHalf;
    const hit = world.castShape(pos, 0, { x: 0, y: -1 }, new RAPIER.Cuboid(h - 0.08, h - 0.05), 0, 0.12, true,
      undefined, r.ghost ? GHOST_GROUPS : ROBOT_GROUPS, undefined, body);
    const wasGrounded = r.grounded;
    r.grounded = hit !== null && vel.y < 4;
    const floor = r.grounded && hit ? hit.collider.parent() : null;
    const floorVel = floor && !floor.isFixed() ? floor.linvel() : ORIGIN;
    if (r.grounded) {
      if (!wasGrounded) this.events.push({ type: 'land', robot: i, x: pos.x, y: pos.y - h });
      r.coyote = TUNE.coyote;
      r.jumping = false;
    } else if (r.coyote > 0) r.coyote--;

    const loose = !r.grounded && r.grip === null;
    r.dangling = loose && this.hangingFrom(i, pos);
    const ghost = loose && (r.dangling || r.ghost);
    if (ghost !== r.ghost) {
      r.ghost = ghost;
      body.collider(0).setCollisionGroups(ghost ? GHOST_GROUPS : ROBOT_GROUPS);
    }

    // Longest flight: distance between leaving one support and reaching the next.
    const supported = r.grounded || r.grip !== null;
    if (supported) {
      if (r.takeoff && r.shorted === 0) this.s.longest = Math.max(this.s.longest, dist(r.takeoff, pos));
      r.takeoff = { x: pos.x, y: pos.y };
    } else if (r.shorted > 0) r.takeoff = null;

    // Grab
    if (!(input & Btn.Grab)) r.grabLock = false;
    const wantGrab = (input & Btn.Grab) !== 0 && !r.grabLock;
    if (r.grip === null && wantGrab) this.tryGrab(i, pos);
    else if (r.grip !== null && !wantGrab) this.letGo(i, pos);

    // Jump, or hop up the cable when a teammate above is holding your weight
    if (pressed & Btn.Jump) r.jumpBuf = TUNE.jumpBuffer;
    else if (r.jumpBuf > 0) r.jumpBuf--;
    if (r.hopCd > 0) r.hopCd--;
    if (r.jumpBuf > 0 && r.grip !== null) {
      this.letGo(i, pos);
      r.grabLock = true;
      if (r.coyote === 0) r.jumpBuf = 0;
    }
    let vy = vel.y;
    if (r.jumpBuf > 0 && r.coyote > 0) {
      vy = Math.max(vel.y, floorVel.y + TUNE.jumpSpeed);
      r.jumpBuf = 0; r.coyote = 0; r.jumping = true; r.grounded = false;
      this.events.push({ type: 'jump', robot: i, x: pos.x, y: pos.y - h });
    } else if (r.jumpBuf > 0 && r.hopCd === 0 && r.dangling) {
      vy = Math.max(vy, 0) * 0.5 + TUNE.hopSpeed;
      r.jumpBuf = 0; r.hopCd = TUNE.hopCooldown;
      this.events.push({ type: 'hop', robot: i, x: pos.x, y: pos.y });
    } else if (r.jumping && vel.y > 3 && !(input & Btn.Jump)) {
      vy = vel.y * 0.8; // short tap, short jump
    } else if (vel.y <= 0) r.jumping = false;
    if (vy !== vel.y) body.setLinvel({ x: vel.x, y: vy }, true);

    // Run. The push is limited, so a heavy enough load can drag a robot that isn't holding on.
    const dir = (input & Btn.Right ? 1 : 0) - (input & Btn.Left ? 1 : 0);
    if (dir !== 0) r.face = dir as 1 | -1;
    if (r.grip === null) {
      let force = 0;
      if (r.grounded) {
        const want = floorVel.x + dir * TUNE.runSpeed;
        const max = dir !== 0 ? TUNE.groundForce : TUNE.brakeForce;
        force = clamp((want - vel.x) * 14, -max, max);
        if (r.shorted > 0) force *= 0.2;
      } else if (dir !== 0 && vel.x * dir < TUNE.runSpeed) {
        force = dir * TUNE.airForce; // steer, but never brake a good fling
      }
      if (force !== 0) body.applyImpulse({ x: force * STEP, y: 0 }, true);
    }

    if ((pressed & Btn.Plug) !== 0) this.togglePlug(i);
  }

  /** True when a taut cable is pulling this robot upward. */
  private hangingFrom(i: number, pos: Point): boolean {
    for (const [k, e] of this.portsOf(i)) {
      const c = this.s.cables[k]!;
      if (this.stretch(c) < 0.05) continue;
      const n = c.beads.length;
      const next = this.body(c.beads[e === 0 ? 2 : n - 3]!).translation();
      const d = dist(pos, next);
      if (d > 0.01 && (next.y - pos.y) / d > 0.35) return true;
    }
    return false;
  }

  private tryGrab(i: number, pos: Point) {
    const r = this.s.robots[i]!;
    const h = TUNE.robotHalf;
    let best: RAPIER.Collider | null = null, at: Point = ORIGIN;
    let bestGap: number = TUNE.grabReach;
    for (const m of this.s.metal) {
      const col = this.world.getCollider(m);
      const hit = col.projectPoint(pos, false);
      if (!hit) continue;
      const p = hit.point;
      const gap = Math.max(Math.abs(p.x - pos.x), Math.abs(p.y - pos.y)) - h;
      if (gap < bestGap) { bestGap = gap; best = col; at = { x: p.x, y: p.y }; }
    }
    if (!best) return;
    const other = best.parent()!;
    const body = this.body(r.body);
    r.gripLocal = this.toLocal(other, at);
    r.gripOn = other.handle;
    r.grip = this.world.createImpulseJoint(
      // Clamping to the robot's edge closes any gap, so a magnet grab snaps flush.
      RAPIER.JointData.revolute({ x: clamp(at.x - pos.x, -h, h), y: clamp(at.y - pos.y, -h, h) }, r.gripLocal), body, other, true).handle;
    this.events.push({ type: 'grab', robot: i, x: at.x, y: at.y });
  }

  /** World point to body-local. Avoids Math.sin and Math.cos, which browsers round differently. */
  private toLocal(b: RAPIER.RigidBody, p: Point): Point {
    const t = b.translation();
    const dx = p.x - t.x, dy = p.y - t.y;
    if (b.isFixed()) return { x: dx, y: dy };
    const [c, s] = cosSin(b.rotation());
    return { x: dx * c + dy * s, y: -dx * s + dy * c };
  }

  private letGo(i: number, pos: Point) {
    const r = this.s.robots[i]!;
    if (r.grip === null) return;
    this.dropJoint(r.grip);
    r.grip = null; r.gripOn = null; r.gripLocal = null;
    this.events.push({ type: 'release', robot: i, x: pos.x, y: pos.y });
  }

  private driveCable(c: Cable, inputs: ArrayLike<number>) {
    let pulling = false;
    for (const e of c.ends) {
      if (e >= 0 && this.s.robots[e]!.shorted === 0 && (inputs[e] ?? 0) & Btn.Reel) pulling = true;
    }
    const before = c.reel;
    if (pulling) {
      if (this.stretch(c) < TUNE.maxStretch) c.reel = Math.max(TUNE.minReel, c.reel - TUNE.reelIn);
    } else c.reel = Math.min(1, c.reel + TUNE.reelOut);
    if (c.reel === before) return;
    const seg = (this.cableLength / TUNE.links) * c.reel;
    for (const h of c.springs) {
      // Rapier's JS API has no setter for a spring's length, so go through the raw joint set. Axis 0 is
      // the one its spring joint uses.
      this.world.getImpulseJoint(h)['rawSet'].jointConfigureMotorPosition(h, 0, seg, TUNE.stiffness, TUNE.damping);
    }
  }

  private driveDoor() {
    const { s, room } = this;
    if (s.opened && s.open < 1) s.open = Math.min(1, s.open + STEP * 1.6);
    const d = room.door;
    this.body(s.door).setNextKinematicTranslation({ x: d.x + d.w / 2, y: d.y + d.h / 2 + s.open * (d.h - 0.05) });
  }

  private measure() {
    for (const c of this.s.cables) {
      let len = 0;
      let prev = this.limit(c.beads[0]!);
      for (let i = 1; i < c.beads.length; i++) {
        const p = this.limit(c.beads[i]!);
        len += dist(prev, p);
        prev = p;
      }
      c.length = len;
    }
    for (const r of this.s.robots) this.limit(r.body);
  }

  /** Cap a body's speed so nothing can be flung through a wall. Returns its position. */
  private limit(handle: number): Point {
    const b = this.body(handle);
    const v = b.linvel();
    const sp = Math.sqrt(v.x * v.x + v.y * v.y);
    if (sp > TUNE.maxSpeed) b.setLinvel({ x: (v.x / sp) * TUNE.maxSpeed, y: (v.y / sp) * TUNE.maxSpeed }, true);
    return b.translation();
  }

  // ---------------------------------------------------------------- rules

  private checkSump() {
    const { s, room } = this;
    s.robots.forEach((r, i) => {
      const p = this.robotPos(i);
      if (inside(p, room.sump)) {
        if (r.shorted === 0) {
          this.letGo(i, p);
          this.events.push({ type: 'short', robot: i, x: p.x, y: p.y });
        }
        r.shorted = 30;
        const b = this.body(r.body), v = b.linvel();
        b.setLinvel({ x: v.x * 0.9, y: v.y * 0.9 }, true);
      } else if (r.shorted > 0) r.shorted--;
    });

    // A crew that is entirely in the drink gets rebooted. While one of them is out, it's a rescue.
    const crew = this.crews();
    s.robots.forEach((r, i) => {
      const lost = s.robots.every((o, j) => crew[j] !== crew[i] || o.shorted > 0);
      r.down = lost ? r.down + 1 : 0;
    });
    const back = s.robots.map((r) => r.down >= TUNE.rebootSteps);
    if (back.some(Boolean)) this.reboot(back);

    for (const c of s.cables) {
      const adrift = c.ends[0] < 0 && c.ends[1] < 0 &&
        c.beads.every((h) => this.body(h).translation().y < room.sump.y + room.sump.h);
      c.sunk = adrift ? c.sunk + 1 : 0;
      if (c.sunk >= TUNE.rebootSteps) {
        c.sunk = 0;
        const at = this.spawnPoint(0);
        this.relay(c, at, { x: at.x - 1.2, y: at.y });
      }
    }
    s.crates.forEach((c, i) => {
      const b = this.body(c.body);
      c.sunk = inside(b.translation(), room.sump) ? c.sunk + 1 : 0;
      if (c.sunk < TUNE.rebootSteps) return;
      c.sunk = 0;
      s.robots.forEach((r, j) => { if (r.gripOn === c.body) this.letGo(j, this.robotPos(j)); });
      b.setTranslation({ x: room.crates[i]!.x, y: room.crates[i]!.y + 1 }, true);
      b.setRotation(0, true);
      b.setLinvel(ORIGIN, true);
      b.setAngvel(0, true);
    });
  }

  private reboot(who: boolean[]) {
    const { s } = this;
    s.robots.forEach((r, i) => {
      if (!who[i]) return;
      const p = this.spawnPoint(i);
      const b = this.body(r.body);
      b.setTranslation(p, true);
      b.setLinvel(ORIGIN, true);
      r.shorted = 0; r.down = 0; r.takeoff = null; r.grabLock = true;
      this.events.push({ type: 'reboot', robot: i, x: p.x, y: p.y });
    });
    for (const c of s.cables) {
      const [a, b] = c.ends;
      if (!((a >= 0 && who[a]) || (b >= 0 && who[b]))) continue;
      const pa = a >= 0 ? this.robotPos(a) : null;
      const pb = b >= 0 ? this.robotPos(b) : null;
      const from = pa ?? { x: pb!.x - 1.2, y: pb!.y };
      this.relay(c, from, pb ?? { x: from.x - 1.2, y: from.y });
    }
  }

  private relay(c: Cable, a: Point, b: Point) {
    this.layout(a, b).forEach((p, i) => {
      const bead = this.body(c.beads[i]!);
      bead.setTranslation(p, true);
      bead.setLinvel(ORIGIN, true);
    });
  }

  private checkCircuit() {
    const { s } = this;
    const crew = this.crews();
    const R = TUNE.terminalRadius;
    // A crew's cables carry power if any of its robots or loose plugs touch the source.
    const touch = (at: Point) => {
      const hit = new Set<number>();
      s.robots.forEach((r, i) => { if (r.shorted === 0 && dist(this.robotPos(i), at) < R) hit.add(crew[i]!); });
      s.cables.forEach((c, k) => {
        for (const e of [0, 1] as const) {
          if (c.ends[e] < 0 && dist(this.body(this.endBead(c, e)).translation(), at) < R) hit.add(this.crewOf(c, k, crew));
        }
      });
      return hit;
    };
    const src = touch(this.source), snk = touch(this.room.socket);
    let live = false;
    s.cables.forEach((c, k) => {
      const id = this.crewOf(c, k, crew);
      c.power = src.has(id) ? (snk.has(id) ? 2 : 1) : 0;
      if (c.power === 2) live = true;
    });
    if (s.opened) return;
    s.charge = clamp(s.charge + (live ? 1 : -2) / TUNE.chargeSteps, 0, 1);
    if (s.charge >= 1) { s.opened = true; this.events.push({ type: 'open' }); }
  }

  private crewOf(c: Cable, k: number, crew: number[]): number {
    const r = c.ends[0] >= 0 ? c.ends[0] : c.ends[1];
    return r >= 0 ? crew[r]! : 100 + k;
  }

  private checkGoals() {
    const { s, room } = this;
    let home = 0;
    s.robots.forEach((r, i) => {
      const p = this.robotPos(i);
      if (inside(p, room.checkpointZone) && r.grounded) r.crossed = true;
      if (r.shorted === 0 && inside(p, room.exit)) home++;
    });
    if (!s.checkpoint && s.robots.every((r) => r.crossed)) {
      s.checkpoint = true;
      this.events.push({ type: 'checkpoint' });
    }
    s.exitHold = home === this.count ? s.exitHold + 1 : 0;
    if (s.wonAt < 0 && s.exitHold >= TUNE.exitSteps) {
      s.wonAt = s.tick;
      this.events.push({ type: 'win' });
    }
  }

  // ---------------------------------------------------------------- sync

  /** Everything needed to continue from this exact moment on another machine. */
  snapshot(): { world: Uint8Array; state: string } {
    return { world: this.world.takeSnapshot(), state: JSON.stringify(this.s) };
  }

  restore(snap: { world: Uint8Array; state: string }) {
    this.world.free();
    this.world = RAPIER.World.restoreSnapshot(snap.world);
    this.s = JSON.parse(snap.state) as State;
    this.events = [];
  }

  /** Fingerprint of every moving body, bit for bit. Two machines in sync always agree on it. */
  hash(): string {
    const f = new Float32Array(1);
    const u = new Uint32Array(f.buffer);
    let h = 0x811c9dc5;
    const mix = (v: number) => {
      f[0] = v;
      h = Math.imul(h ^ (u[0]! & 0xffff), 0x01000193);
      h = Math.imul(h ^ (u[0]! >>> 16), 0x01000193);
    };
    const add = (handle: number) => {
      const b = this.body(handle), t = b.translation(), v = b.linvel();
      mix(t.x); mix(t.y); mix(v.x); mix(v.y);
    };
    for (const r of this.s.robots) add(r.body);
    for (const c of this.s.cables) c.beads.forEach(add);
    for (const c of this.s.crates) add(c.body);
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  free() { this.world.free(); }
}

/** Cosine and sine from + - * / only, so every browser agrees to the last bit. */
export function cosSin(angle: number): [number, number] {
  // Shrink the angle until a short Taylor series is exact enough, then double back up.
  const x = angle / 256, x2 = x * x;
  let c = 1 - (x2 / 2) * (1 - x2 / 12);
  let s = x * (1 - (x2 / 6) * (1 - x2 / 20));
  for (let i = 0; i < 8; i++) {
    const c2 = c * c - s * s;
    s = 2 * s * c;
    c = c2;
  }
  return [c, s];
}
