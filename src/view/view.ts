// Lets the renderer run on hosts whose security policy forbids eval.
import 'pixi.js/unsafe-eval';
import { Application, Container, FillGradient, Graphics, Text } from 'pixi.js';
import type { Point, Room } from '../sim/room';
import type { Sim } from '../sim/sim';

/** Pixels per metre before the whole room is scaled to fit the window. */
const U = 40;
const TAU = Math.PI * 2;
/** Below this many screen pixels per metre the whole room is too small to play, so the camera zooms in. */
const SMALL = 22;
/** Zoomed-in scale, and the least width of room it must still show. */
const CLOSE = 28, MIN_WIDTH = 13;

export const ROBOTS = [
  { name: 'Ember', color: 0xff6b4a },
  { name: 'Sol', color: 0xffc83d },
  { name: 'Fern', color: 0x5fd99a },
  { name: 'Skye', color: 0x5ab8ff },
  { name: 'Iris', color: 0xb993ff },
  { name: 'Chalk', color: 0xf6ead6 },
] as const;

const C = {
  ink: 0x0c1d20, wall: 0x1d3d41, wallLit: 0x2f5a5d, seam: 0x173236, metal: 0xaebfbc, metalLit: 0xe3ece9, metalDark: 0x6d8482,
  coolant: 0xff4f8b, coolantLit: 0xffa3c4, cable: 0xe8893b, cableDark: 0x5a3015, live: 0xfff3b0, glow: 0xffd34d,
};

const mix = (a: number, b: number, t: number) => {
  const ch = (s: number) => Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t) << s;
  return ch(16) | ch(8) | ch(0);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

interface Pose { robots: Point[]; beads: Point[][]; crates: (Point & { a: number })[]; door: number }
interface Spark { x: number; y: number; vx: number; vy: number; life: number; max: number; color: number; size: number; heavy: boolean }

export interface Marker { robot: number; label: string }

class RobotSprite {
  root = new Container();
  private body = new Container();
  private wheels: Graphics[] = [];
  private eyes = new Graphics();
  private squash = 0;
  private squashV = 0;
  private roll = 0;
  private look = 1;
  private blink = 0;

  constructor(readonly index: number) {
    const color = ROBOTS[index]!.color;
    const dark = mix(color, C.ink, 0.45);
    const g = new Graphics();
    // Treads
    g.roundRect(-18, 8, 36, 11, 5.5).fill(0x22282c);
    // Shell
    g.roundRect(-17, -16, 34, 27, 8).fill(color);
    g.roundRect(-17, 2, 34, 9, 5).fill(dark);
    g.roundRect(-13, -14.5, 26, 3, 1.5).fill({ color: 0xffffff, alpha: 0.35 });
    // Visor
    g.roundRect(-13, -9, 26, 12, 5).fill(0x12262b);
    this.headgear(g, color, dark);
    this.body.addChild(g);
    for (const x of [-11, 0, 11]) {
      const w = new Graphics().circle(0, 0, 4).fill(0x8b979b).rect(-3, -0.8, 6, 1.6).fill(0x22282c);
      w.position.set(x, 13.5);
      this.wheels.push(w);
      this.body.addChild(w);
    }
    this.body.addChild(this.eyes);
    this.body.pivot.set(0, 18);
    this.body.y = 18;
    this.root.addChild(this.body);
  }

  /** Each robot has its own silhouette, so colour is never the only way to tell them apart. */
  private headgear(g: Graphics, color: number, dark: number) {
    const line = { width: 2.5, color: dark, cap: 'round' as const };
    switch (this.index) {
      case 0: g.moveTo(0, -16).lineTo(0, -24).stroke(line).circle(0, -26, 3.2).fill(color); break;
      case 1: for (const s of [-1, 1]) g.moveTo(s * 9, -15).lineTo(s * 13, -25).stroke({ ...line, width: 4, color }); break;
      case 2: g.poly([-10, -15, 0, -26, 10, -15]).fill(dark); break;
      case 3: g.moveTo(5, -16).lineTo(5, -22).stroke(line).ellipse(5, -24, 11, 2.6).fill(color); break;
      case 4: g.roundRect(-8, -25, 16, 10, 2).fill(dark).rect(-12, -17, 24, 2.5).fill(dark); break;
      default: for (const x of [-9, 0, 9]) g.circle(x, -17, 4.6).fill(color);
    }
  }

  kick(v: number) { this.squashV += v; }

  update(dt: number, p: Point, vx: number, face: number, shorted: boolean, held: boolean, t: number) {
    this.root.position.set(p.x, p.y);
    // Small sub-steps keep the spring stable when the frame rate drops.
    for (let left = dt; left > 0; left -= 0.008) {
      const h = Math.min(left, 0.008);
      this.squashV += (-this.squash * 260 - this.squashV * 16) * h;
      this.squash += this.squashV * h;
    }
    const s = Math.max(-0.25, Math.min(0.25, this.squash));
    this.body.scale.set(1 - s * 0.7, 1 + s);
    this.body.rotation = shorted ? 0.25 + Math.sin(t * 40) * 0.03 : lerp(this.body.rotation, held ? 0 : vx * 0.012, Math.min(1, dt * 12));
    this.roll += vx * dt * 6;
    for (const w of this.wheels) w.rotation = this.roll;
    this.look = lerp(this.look, face, Math.min(1, dt * 14));
    this.blink = this.blink > 0 ? this.blink - dt : Math.random() < dt * 0.25 ? 0.12 : 0;
    const e = this.eyes.clear();
    const x = this.look * 4;
    if (shorted) {
      for (const o of [-6, 6]) e.moveTo(o - 2.5, -5.5).lineTo(o + 2.5, -0.5).moveTo(o + 2.5, -5.5).lineTo(o - 2.5, -0.5);
      e.stroke({ width: 1.8, color: C.coolantLit, cap: 'round' });
    } else if (this.blink > 0) {
      e.rect(x - 7, -3.6, 5, 1.6).rect(x + 2, -3.6, 5, 1.6).fill(0xeafff6);
    } else {
      const h = held ? 3.6 : 6.4;
      e.roundRect(x - 6.5, -3 - h / 2, 4.4, h, 2).roundRect(x + 2.1, -3 - h / 2, 4.4, h, 2).fill(0xeafff6);
    }
  }
}

export class View {
  app = new Application();
  private world = new Container();
  private scene = new Container();
  private room!: Room;
  private sim!: Sim;
  private robots: RobotSprite[] = [];
  private crates: Container[] = [];
  private doorG = new Container();
  private cableG = new Graphics();
  private fxBack = new Graphics();
  private fx = new Graphics();
  private coolant = new Graphics();
  private ui = new Graphics();
  private labels: Text[] = [];
  private sparks: Spark[] = [];
  private prev!: Pose;
  private cur!: Pose;
  private shake = 0;
  private time = 0;
  private charge = 0;
  /** Camera centre in room pixels, and screen pixels per room pixel. */
  private cam = { x: 0, y: 0, scale: 0 };
  /** Counts down while a new room is shown whole before zooming in. */
  private intro = 0;
  /** True on screens where the camera follows the players. */
  zooms = false;
  /** Show the whole room even on a small screen. */
  overview = false;
  readonly calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

  async init(host: HTMLElement) {
    await this.app.init({
      preference: 'webgl', background: C.ink, antialias: true, resizeTo: host,
      resolution: Math.min(2, devicePixelRatio || 1), autoDensity: true, autoStart: false,
    });
    host.appendChild(this.app.canvas);
    new ResizeObserver(() => { this.app.resize(); this.cam.scale = 0; }).observe(host);
    this.app.stage.addChild(this.world);
    this.world.addChild(this.scene);
  }

  setSim(sim: Sim) {
    this.sim = sim;
    this.room = sim.room;
    this.scene.removeChildren().forEach((c) => c.destroy({ children: true }));
    this.robots = []; this.crates = []; this.labels = []; this.sparks = [];
    this.cableG = new Graphics(); this.fxBack = new Graphics(); this.fx = new Graphics();
    this.coolant = new Graphics(); this.ui = new Graphics();
    const crateLayer = new Container(), robotLayer = new Container();
    const frame = new Graphics().rect(0, 0, this.room.width * U, this.room.height * U).fill(0xffffff);
    this.scene.mask = frame;
    this.scene.addChild(frame, this.backdrop(), this.structures(), this.buildDoor(), this.fxBack);
    for (const c of this.room.crates) {
      const g = crate(c.size * U);
      this.crates.push(g);
      crateLayer.addChild(g);
    }
    sim.s.robots.forEach((_, i) => {
      const r = new RobotSprite(i);
      this.robots.push(r);
      robotLayer.addChild(r.root);
    });
    this.scene.addChild(crateLayer, this.cableG, robotLayer, this.coolant, this.fx, this.ui);
    for (let i = 0; i < 6; i++) {
      const t = new Text({ text: '', style: { fontFamily: 'Chakra Petch, sans-serif', fontSize: 15, fontWeight: '700', fill: C.ink } });
      t.anchor.set(0.5);
      t.resolution = 3;
      this.labels.push(t);
      this.scene.addChild(t);
    }
    this.prev = this.cur = this.pose();
    this.overview = false;
    this.intro = this.calm ? 0 : 1.3;
    this.cam.scale = 0;
  }

  // ------------------------------------------------------------ static art

  private X(x: number) { return x * U; }
  private Y(y: number) { return (this.room.height - y) * U; }
  private P(p: Point): Point { return { x: p.x * U, y: this.Y(p.y) }; }

  private backdrop(): Container {
    const w = this.room.width * U, h = this.room.height * U;
    const c = new Container();
    const sky = new FillGradient({ type: 'linear', start: { x: 0, y: 0 }, end: { x: 0, y: 1 },
      colorStops: [{ offset: 0, color: 0x0f2a33 }, { offset: 0.55, color: 0x1f5358 }, { offset: 0.8, color: 0x4b8176 }, { offset: 1, color: 0x7fa389 }] });
    const g = new Graphics().rect(0, 0, w, h).fill(sky);
    // Moon with a soft halo
    for (const [r, a] of [[150, 0.05], [118, 0.07], [92, 0.1]] as const) g.circle(330, 150, r).fill({ color: 0xdff5e4, alpha: a });
    g.circle(330, 150, 66).fill(0xe9f3dc);
    for (const [x, y, r] of [[308, 132, 13], [350, 168, 18], [344, 118, 7], [300, 172, 8]] as const) g.circle(x, y, r).fill(0xcfe0c6);
    // Scrap heaps, far to near. The seed only shapes scenery.
    let seed = 11;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (const [base, height, color, step] of [[470, 150, 0x2c666a, 60], [540, 170, 0x215055, 74], [620, 190, 0x183f45, 90]] as const) {
      const pts = [0, h];
      for (let x = -20; x <= w + step; x += step * (0.35 + rnd() * 0.6)) {
        const y = base - (Math.sin(x / 170 + base) * 0.5 + 0.5) * height * 0.6 - rnd() * 42;
        pts.push(x, y, x + 8 + rnd() * 22, y + rnd() * 12);
      }
      pts.push(w, h);
      g.poly(pts).fill(color);
    }
    // Crane
    const cr = { width: 7, color: 0x183f45 };
    g.moveTo(1010, 640).lineTo(1010, 120).moveTo(1040, 640).lineTo(1040, 120).stroke(cr);
    g.moveTo(640, 150).lineTo(1190, 150).moveTo(700, 172).lineTo(1190, 172).stroke(cr);
    for (let y = 130; y < 640; y += 34) g.moveTo(1010, y).lineTo(1040, y + 34);
    for (let x = 700; x < 1180; x += 30) g.moveTo(x, 150).lineTo(x + 30, 172);
    g.moveTo(1025, 90).lineTo(660, 150).moveTo(1025, 90).lineTo(1180, 150).stroke({ width: 3, color: 0x183f45 });
    g.moveTo(700, 172).lineTo(700, 250).stroke({ width: 2.5, color: 0x183f45 });
    g.arc(700, 262, 12, -Math.PI / 2, Math.PI * 0.8).stroke({ width: 5, color: 0x183f45 });
    c.addChild(g);
    return c;
  }

  private structures(): Container {
    const { room } = this;
    const g = new Graphics();
    // Coolant tank interior
    const s = room.sump;
    g.rect(this.X(s.x), this.Y(5), s.w * U, 5 * U).fill({ color: C.ink, alpha: 0.55 });
    for (const b of room.blocks) {
      if (b.metal || b.x < 0 || b.x >= room.width || b.y < 0 || b.y >= room.height) continue;
      const x = this.X(b.x), y = this.Y(b.y + b.h), w = b.w * U, h = b.h * U;
      g.rect(x, y, w, h).fill(C.wall);
      for (let k = 80; k < w; k += 80) g.moveTo(x + k, y).lineTo(x + k, y + h);
      for (let k = 60; k < h; k += 60) g.moveTo(x, y + k).lineTo(x + w, y + k);
      g.stroke({ width: 2, color: C.seam });
      g.rect(x, y, w, 6).fill(C.wallLit);
    }
    for (const b of room.blocks) {
      if (!b.metal) continue;
      const x = this.X(b.x), y = this.Y(b.y + b.h), w = b.w * U, h = b.h * U;
      g.roundRect(x, y, w, h, 3).fill(C.metal);
      g.rect(x + 2, y + h - 6, w - 4, 6).fill(C.metalDark);
      g.rect(x + 2, y, w - 4, 4).fill(C.metalLit);
      for (let k = 12; k < w - 6; k += 24) g.circle(x + k, y + h / 2, 2.6).fill(C.metalDark);
    }
    // Beam hangers
    for (const x of [10.2, 14.3]) {
      g.moveTo(this.X(x), this.Y(8.7)).lineTo(this.X(x), 0).stroke({ width: 4, color: 0x14343a });
    }
    for (const p of room.pegs) {
      const q = this.P(p), r = p.r * U;
      g.moveTo(q.x, q.y).lineTo(q.x, 0).stroke({ width: 5, color: 0x14343a });
      g.circle(q.x, q.y, r).fill(C.metalDark).circle(q.x, q.y, r - 4).fill(C.cable).circle(q.x, q.y, 4).fill(C.ink);
    }
    // Exit bay
    const e = room.exit;
    const ex = this.X(e.x), ey = this.Y(e.y + 3.4), eh = 3.4 * U;
    g.roundRect(ex, ey, e.w * U, eh, 0).fill({ color: 0x8ff0c0, alpha: 0.13 });
    for (let k = 0; k < 3; k++) {
      const ax = ex + 62 + k * 30, ay = ey + 36;
      g.moveTo(ax, ay - 9).lineTo(ax + 11, ay).lineTo(ax, ay + 9).stroke({ width: 5, color: 0x8ff0c0, cap: 'round', join: 'round' });
    }
    const box = new Container();
    const label = new Text({ text: 'Exit', style: { fontFamily: 'Chakra Petch, sans-serif', fontSize: 24, fontWeight: '700', fill: 0x8ff0c0 } });
    label.position.set(ex + 8, ey + 20);
    label.resolution = 2;
    box.addChild(g, label);
    return box;
  }

  private buildDoor(): Container {
    const d = this.room.door, w = d.w * U, h = d.h * U;
    const g = new Graphics().rect(-w / 2, -h / 2, w, h).fill(C.metalDark);
    const mask = new Graphics().rect(-w / 2, -h / 2, w, h).fill(0xffffff);
    const stripes = new Graphics();
    for (let y = -h; y < h; y += 26) stripes.poly([-w / 2, y + 24, w / 2, y, w / 2, y + 13, -w / 2, y + 37]).fill(C.glow);
    stripes.mask = mask;
    this.doorG = new Container();
    this.doorG.addChild(g, mask, stripes);
    this.doorG.x = this.X(d.x + d.w / 2);
    return this.doorG;
  }

  // ------------------------------------------------------------ per step

  private pose(): Pose {
    const { sim } = this;
    return {
      robots: sim.s.robots.map((_, i) => this.P(sim.robotPos(i))),
      beads: sim.s.cables.map((c) => c.beads.map((h) => this.P(sim.body(h).translation()))),
      crates: sim.s.crates.map((c) => {
        const b = sim.body(c.body);
        return { ...this.P(b.translation()), a: -b.rotation() };
      }),
      door: this.Y(sim.body(sim.s.door).translation().y),
    };
  }

  /** Call after every simulation step, so drawing can blend between the last two. */
  stepped() {
    this.prev = this.cur;
    this.cur = this.pose();
    // Teleports (reboots) should not smear across the screen.
    this.cur.robots.forEach((p, i) => { if (Math.abs(p.x - this.prev.robots[i]!.x) > U * 2) this.prev = this.cur; });
    for (const e of this.sim.events) {
      if ('robot' in e) {
        const at = this.P(e);
        const r = this.robots[e.robot]!;
        const color = ROBOTS[e.robot]!.color;
        if (e.type === 'jump' || e.type === 'hop') { r.kick(4); this.burst(at, 5, 0xbfd5cf, 70, true); }
        if (e.type === 'land') { r.kick(-4); this.burst(at, 5, 0xbfd5cf, 80, true); }
        if (e.type === 'grab') { r.kick(-3); this.burst(at, 8, C.live, 150); }
        if (e.type === 'plug') this.burst(at, 16, C.glow, 190);
        if (e.type === 'unplug') this.burst(at, 9, C.cable, 150);
        if (e.type === 'short') { this.burst(at, 34, C.coolantLit, 260); this.shake = 7; }
        if (e.type === 'reboot') this.burst(at, 22, color, 200);
      } else if (e.type === 'open') { this.shake = 9; this.burst({ x: this.doorG.x, y: this.Y(5) }, 40, C.glow, 300); }
      else if (e.type === 'win') this.robots.forEach((r, i) => this.burst(this.cur.robots[i]!, 26, ROBOTS[r.index]!.color, 320));
    }
  }

  private burst(at: Point, n: number, color: number, speed: number, dust = false) {
    if (this.sparks.length > 400) return;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU, v = speed * (0.3 + Math.random() * 0.7);
      const max = dust ? 0.4 : 0.3 + Math.random() * 0.4;
      this.sparks.push({ x: at.x, y: at.y, vx: Math.cos(a) * v, vy: dust ? -Math.random() * 40 : Math.sin(a) * v - 40, life: max, max, color, size: dust ? 4 : 2.4, heavy: !dust });
    }
  }

  // ------------------------------------------------------------ per frame

  /** `focus` lists the robots the camera must keep in view, or is null behind the menu. */
  draw(dt: number, alpha: number, markers: Marker[], latch: number[], focus: number[] | null) {
    const { sim } = this;
    this.time += dt;
    const t = this.time;
    const at = (a: Point, b: Point) => ({ x: lerp(a.x, b.x, alpha), y: lerp(a.y, b.y, alpha) });

    const robots = this.cur.robots.map((p, i) => at(this.prev.robots[i]!, p));
    sim.s.robots.forEach((r, i) => {
      const vx = (this.cur.robots[i]!.x - this.prev.robots[i]!.x) / U * 60;
      this.robots[i]!.update(dt, robots[i]!, vx, r.face, r.shorted > 0, r.grip !== null, t);
      if (r.shorted > 0 && Math.random() < dt * 14) this.burst(robots[i]!, 2, C.coolantLit, 120);
    });
    this.cur.crates.forEach((c, i) => {
      const p = this.prev.crates[i]!, q = at(p, c);
      this.crates[i]!.position.set(q.x, q.y);
      this.crates[i]!.rotation = lerp(p.a, Math.abs(c.a - p.a) > 1 ? p.a : c.a, alpha);
    });
    this.doorG.y = lerp(this.prev.door, this.cur.door, alpha);

    this.drawCables(this.cur.beads.map((b, k) => b.map((p, i) => at(this.prev.beads[k]![i]!, p))), t);
    this.drawTerminals(t);
    this.drawCoolant(t);
    this.aim(dt, robots, focus);
    this.drawMarkers(robots, markers, latch, t);
    this.drawSparks(dt);

    this.shake = Math.max(0, this.shake - dt * 28);
    const amp = this.calm ? 0 : this.shake;
    const { width, height } = this.app.screen;
    this.world.scale.set(this.cam.scale);
    this.world.position.set(width / 2 - this.cam.x * this.cam.scale + (Math.random() - 0.5) * amp,
      height / 2 - this.cam.y * this.cam.scale + (Math.random() - 0.5) * amp);
    this.app.render();
  }

  /** Whole room when it fits at a playable size. Otherwise follow the players and whoever they're cabled to. */
  private aim(dt: number, robots: Point[], focus: number[] | null) {
    const { width, height } = this.app.screen;
    const W = this.room.width * U, H = this.room.height * U;
    const whole = Math.min(width / W, height / H);
    this.zooms = whole * U < SMALL && focus !== null;
    this.intro = Math.max(0, this.intro - dt);
    let scale = whole, x = W / 2, y = H / 2;
    if (whole * U < SMALL && focus === null) {
      scale = Math.max(width / W, height / H);
      x = 12 * U;
    } else if (this.zooms && !this.overview && this.intro === 0) {
      const close = Math.max(whole, Math.min(CLOSE, width / MIN_WIDTH) / U);
      const pad = 3 * U;
      const box = (ids: number[]) => {
        const xs = ids.map((i) => robots[i]!.x), ys = ids.map((i) => robots[i]!.y);
        const l = Math.min(...xs), r = Math.max(...xs), t = Math.min(...ys), b = Math.max(...ys);
        return { x: (l + r) / 2, y: (t + b) / 2, w: r - l + pad, h: b - t + pad };
      };
      let shown = [...focus!];
      for (const c of this.sim.s.cables) {
        const [a, b] = c.ends;
        for (const [me, mate] of [[a, b], [b, a]] as const) {
          if (me < 0 || mate < 0 || !focus!.includes(me) || shown.includes(mate)) continue;
          const wider = box([...shown, mate]);
          if (wider.w * close <= width && wider.h * close <= height) shown = [...shown, mate];
        }
      }
      const b = box(shown);
      scale = Math.max(whole, Math.min(close, width / b.w, height / b.h));
      x = b.x;
      y = b.y;
    }
    const cam = this.cam;
    const k = cam.scale === 0 ? 1 : 1 - Math.exp(-dt * 5);
    cam.scale = lerp(cam.scale, scale, k);
    // Never show past the edge of the room, unless the screen is bigger than the room.
    const hold = (v: number, half: number, size: number) => (half * 2 >= size ? size / 2 : Math.max(half, Math.min(size - half, v)));
    cam.x = hold(lerp(cam.x, x, k), width / 2 / cam.scale, W);
    cam.y = hold(lerp(cam.y, y, k), height / 2 / cam.scale, H);
  }

  private drawCables(paths: Point[][], t: number) {
    const g = this.cableG.clear();
    const { sim } = this;
    paths.forEach((pts, k) => {
      const c = sim.s.cables[k]!;
      const trace = () => {
        g.moveTo(pts[0]!.x, pts[0]!.y);
        for (let i = 1; i < pts.length - 1; i++) {
          const a = pts[i]!, b = pts[i + 1]!;
          g.quadraticCurveTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2);
        }
        g.lineTo(pts[pts.length - 1]!.x, pts[pts.length - 1]!.y);
        return g;
      };
      const pull = Math.max(0, Math.min(1, sim.stretch(c) / 1.4));
      const flat = { cap: 'round' as const, join: 'round' as const };
      if (c.power === 2) {
        trace().stroke({ width: 22, color: C.glow, alpha: 0.16 + 0.06 * Math.sin(t * 30), ...flat });
        trace().stroke({ width: 13, color: C.glow, alpha: 0.35, ...flat });
      } else if (c.power === 1) trace().stroke({ width: 15, color: C.glow, alpha: 0.14 + 0.06 * Math.sin(t * 6), ...flat });
      const width = 7.5 - pull * 2.5;
      trace().stroke({ width: width + 3, color: C.cableDark, ...flat });
      trace().stroke({ width, color: c.power === 2 ? C.live : mix(C.cable, 0xffe0d0, pull * 0.8), ...flat });
      if (c.power > 0) {
        // Pulses running along the cable
        for (let n = 0; n < 4; n++) {
          const f = ((t * (c.power === 2 ? 1.6 : 0.5) + n / 4) % 1) * (pts.length - 1);
          const i = Math.floor(f), a = pts[i]!, b = pts[Math.min(i + 1, pts.length - 1)]!;
          g.circle(lerp(a.x, b.x, f - i), lerp(a.y, b.y, f - i), 4).fill(0xffffff);
        }
      }
      for (const e of [0, 1] as const) {
        if (c.ends[e] >= 0) continue;
        const p = pts[e === 0 ? 0 : pts.length - 1]!, q = pts[e === 0 ? 1 : pts.length - 2]!;
        const dx = p.x - q.x, dy = p.y - q.y, d = Math.hypot(dx, dy) || 1;
        const ux = dx / d, uy = dy / d;
        g.moveTo(p.x - ux * 5, p.y - uy * 5).lineTo(p.x + ux * 5, p.y + uy * 5).stroke({ width: 13, color: 0x2b3438, cap: 'round' });
        for (const s of [-3.4, 3.4]) {
          g.moveTo(p.x + ux * 9 - uy * s, p.y + uy * 9 + ux * s).lineTo(p.x + ux * 16 - uy * s, p.y + uy * 16 + ux * s);
        }
        g.stroke({ width: 2.6, color: C.metalLit, cap: 'round' });
      }
    });
  }

  private drawTerminals(t: number) {
    const g = this.fxBack.clear();
    const { sim } = this;
    this.charge = sim.s.opened ? 1 : sim.s.charge;
    const src = this.P(sim.source), snk = this.P(this.room.socket);
    const hot = sim.s.cables.some((c) => c.power > 0);
    // Source: a bolt in a ring
    const pulse = 0.5 + 0.5 * Math.sin(t * 4);
    g.circle(src.x, src.y, 34 + pulse * 5).fill({ color: C.glow, alpha: 0.12 + (hot ? 0.12 : 0) });
    g.circle(src.x, src.y, 22).fill(0x12262b).circle(src.x, src.y, 22).stroke({ width: 4, color: C.glow });
    g.poly([3, -14, -9, 2, -1, 2, -3, 14, 9, -3, 1, -3].map((v, i) => v + (i % 2 ? src.y : src.x))).fill(C.glow);
    // Socket: two slots, with a ring that fills as it charges
    const on = this.charge >= 1;
    g.circle(snk.x, snk.y, 22).fill(on ? 0x1d5a44 : 0x12262b).circle(snk.x, snk.y, 22).stroke({ width: 4, color: on ? 0x8ff0c0 : C.metalDark });
    g.roundRect(snk.x - 9, snk.y - 8, 5, 16, 2).roundRect(snk.x + 4, snk.y - 8, 5, 16, 2).fill(on ? 0x8ff0c0 : C.metal);
    if (this.charge > 0 && !on) {
      g.moveTo(snk.x, snk.y - 22).arc(snk.x, snk.y, 22, -Math.PI / 2, -Math.PI / 2 + TAU * this.charge).stroke({ width: 6, color: C.live });
    }
    // Conduit from the socket up to the door
    g.moveTo(snk.x, snk.y - 24).lineTo(snk.x, this.Y(8.3)).lineTo(this.X(this.room.door.x), this.Y(8.3)).stroke({ width: 4, color: on ? 0x8ff0c0 : 0x14343a });
  }

  private drawCoolant(t: number) {
    const g = this.coolant.clear();
    const s = this.room.sump;
    const x0 = this.X(s.x), w = s.w * U, top = this.Y(s.y + s.h), h = s.h * U;
    const pts = [x0, top + h];
    for (let k = 0; k <= 24; k++) pts.push(x0 + (w * k) / 24, top + Math.sin(t * 2.2 + k * 0.8) * 2.6 + Math.sin(t * 1.3 - k * 0.45) * 2);
    pts.push(x0 + w, top + h);
    for (let k = 1; k <= 3; k++) g.rect(x0, top - k * 16, w, k * 16).fill({ color: C.coolant, alpha: 0.07 });
    g.poly(pts).fill({ color: C.coolant, alpha: 0.82 });
    g.poly(pts.slice(2, -2), false).stroke({ width: 4, color: C.coolantLit, join: 'round' });
    for (let k = 0; k < 7; k++) {
      const f = (t * (0.18 + k * 0.03) + k * 0.37) % 1;
      g.circle(x0 + ((k * 0.618) % 1) * w * 0.92 + 12, top + h * (1 - f), 2 + (k % 3)).fill({ color: C.coolantLit, alpha: 0.7 * (1 - f * 0.4) });
    }
  }

  private drawMarkers(robots: Point[], markers: Marker[], latch: number[], t: number) {
    const g = this.ui.clear();
    const { sim } = this;
    for (const l of this.labels) l.visible = false;
    sim.s.robots.forEach((r, i) => {
      if (r.grip === null) return;
      const grip = sim.gripPoint(i);
      if (!grip) return;
      const q = this.P(grip);
      for (const k of [0, 1]) {
        const f = (t * 2 + k / 2) % 1;
        g.circle(q.x, q.y, 6 + f * 14).stroke({ width: 2.5, color: C.live, alpha: 0.8 * (1 - f) });
      }
      g.circle(q.x, q.y, 5).fill(C.live);
    });
    // Labels keep a readable size on screen however far out the camera is.
    const z = Math.max(1, Math.min(2, 0.85 / this.cam.scale));
    markers.forEach((m, k) => {
      const p = robots[m.robot]!;
      const y = p.y - 32 - 12 * z + Math.sin(t * 5) * 2;
      const color = ROBOTS[m.robot]!.color;
      g.poly([p.x - 7 * z, y + 9 * z, p.x + 7 * z, y + 9 * z, p.x, y + 17 * z]).fill(0xffffff);
      g.circle(p.x, y, 12 * z).fill(0xffffff).circle(p.x, y, 12 * z).stroke({ width: 2.5 * z, color });
      const l = this.labels[k]!;
      l.text = m.label;
      l.scale.set(z);
      l.position.set(p.x, y);
      l.visible = true;
      const plug = sim.reachablePlug(m.robot);
      if (plug) {
        const c = sim.s.cables[plug[0]]!;
        const q = this.P(sim.body(plug[1] === 0 ? c.beads[0]! : c.beads[c.beads.length - 1]!).translation());
        g.circle(q.x, q.y, 18 + Math.sin(t * 8) * 2).stroke({ width: 3, color: 0xffffff });
      }
    });
    // Padlock beside robots that are holding or reeling by themselves
    latch.forEach((bits, i) => {
      if (!bits || markers.some((m) => m.robot === i)) return;
      const x = robots[i]!.x + 20 + 10 * z, y = robots[i]!.y - 6;
      g.moveTo(x - 5 * z, y - 3 * z).arc(x, y - 3 * z, 5 * z, Math.PI, 0).stroke({ width: 3 * z, color: C.live });
      g.roundRect(x - 8 * z, y - 3 * z, 16 * z, 12 * z, 3 * z).fill(C.live);
      g.circle(x, y + 3 * z, 2 * z).fill(C.ink);
    });
    this.drawPointers(g, robots, z);
  }

  /** Arrows at the screen edge toward robots the camera can't fit. */
  private drawPointers(g: Graphics, robots: Point[], z: number) {
    if (!this.zooms) return;
    const { width, height } = this.app.screen;
    const { x: cx, y: cy, scale } = this.cam;
    const hw = width / 2 / scale, hh = height / 2 / scale, r = 11 * z;
    robots.forEach((p, i) => {
      const dx = p.x - cx, dy = p.y - cy;
      if (Math.abs(dx) < hw + 8 && Math.abs(dy) < hh + 8) return;
      const x = cx + Math.max(-hw + r * 1.8, Math.min(hw - r * 1.8, dx));
      const y = cy + Math.max(-hh + r * 1.8, Math.min(hh - r * 1.8, dy));
      const d = Math.hypot(p.x - x, p.y - y) || 1, ux = (p.x - x) / d, uy = (p.y - y) / d;
      g.poly([x + ux * r * 1.6, y + uy * r * 1.6, x - uy * r * 0.8, y + ux * r * 0.8, x + uy * r * 0.8, y - ux * r * 0.8]).fill(0xffffff);
      g.circle(x, y, r).fill(ROBOTS[i]!.color).circle(x, y, r).stroke({ width: 2.5 * z, color: 0xffffff });
    });
  }

  private drawSparks(dt: number) {
    const g = this.fx.clear();
    this.sparks = this.sparks.filter((s) => (s.life -= dt) > 0);
    for (const s of this.sparks) {
      if (s.heavy) s.vy += 620 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      const f = s.life / s.max;
      g.circle(s.x, s.y, s.size * (s.heavy ? f + 0.3 : 1.6 - f)).fill({ color: s.color, alpha: s.heavy ? f : f * 0.5 });
    }
  }
}

function crate(size: number): Container {
  const h = size / 2;
  const g = new Graphics()
    .roundRect(-h, -h, size, size, 4).fill(C.metalDark)
    .roundRect(-h + 4, -h + 4, size - 8, size - 8, 2).fill(C.metal)
    .moveTo(-h + 7, -h + 7).lineTo(h - 7, h - 7).moveTo(h - 7, -h + 7).lineTo(-h + 7, h - 7).stroke({ width: 5, color: C.metalDark });
  for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) g.circle(x * (h - 5), y * (h - 5), 2.4).fill(C.metalLit);
  return g;
}
