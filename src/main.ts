import '@fontsource/chakra-petch/latin-400.css';
import '@fontsource/chakra-petch/latin-700.css';
import './style.css';
import { audio, sfx, unlockAudio } from './audio';
import { Controls } from './input/controls';
import { chaos, frameShare, runCheck } from './sim/check';
import { testYard } from './sim/room';
import { MAX_ROBOTS, MIN_ROBOTS, STEP, Sim, initPhysics } from './sim/sim';
import { ROBOTS, View } from './view/view';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const show = (id: string, on: boolean) => { $(id).hidden = !on; };

/** Browser storage can be missing or blocked, and the game should still run. */
const store = {
  get(k: string): number | null { try { const v = localStorage.getItem(`livewire.${k}`); return v === null ? null : Number(v); } catch { return null; } },
  set(k: string, v: number) { try { localStorage.setItem(`livewire.${k}`, String(v)); } catch { /* not saved */ } },
};

const clock = (ticks: number) => {
  const s = Math.floor(ticks * STEP);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

type Mode = 'menu' | 'play' | 'pause' | 'won';
let mode: Mode = 'menu';
let count = Math.min(MAX_ROBOTS, Math.max(MIN_ROBOTS, store.get('count') ?? 2));
let sim: Sim;
let demo: ((t: number) => number[]) | null = null;
let slow = 0;
/** Playing with the on-screen buttons. */
let touch = false;
let wonFor = 0;

const view = new View();
const controls = new Controls();

function load(robots: number) {
  sim?.free();
  sim = new Sim(testYard, robots);
  view.setSim(sim);
  controls.reset(robots);
  slow = 0;
  wonFor = 0;
}

function setMode(next: Mode) {
  mode = next;
  show('menu', next === 'menu');
  show('paused', next === 'pause');
  show('won', next === 'won');
  show('hud', next !== 'menu');
  touch = next !== 'menu' && matchMedia('(pointer: coarse)').matches;
  show('touch', touch);
  document.body.classList.toggle('touch', touch);
  controls.enabled = next === 'play';
  if (touch && next === 'play') controls.ensure('keys1');
}

function toMenu() {
  controls.players = [];
  load(MAX_ROBOTS);
  demo = chaos(MAX_ROBOTS, 3);
  setMode('menu');
}

function play() {
  unlockAudio();
  demo = null;
  load(count);
  $('map').setAttribute('aria-pressed', 'false');
  const best = store.get(`best.${count}`);
  $('best').textContent = best ? `Best ${clock(best)}` : '';
  setMode('play');
  (document.activeElement as HTMLElement | null)?.blur();
}

// ---------------------------------------------------------------- hints

function hint(): string {
  const s = sim.s;
  if (s.wonAt >= 0) return '';
  const reel = touch ? 'switch on Grab and Reel' : 'hold Grab and Reel';
  if (s.opened) {
    const up = s.robots.filter((_, i) => sim.robotPos(i).y > testYard.exit.y && sim.robotPos(i).x > 26).length;
    if (up === 0) return 'Stand on a teammate to reach the ledge.';
    return up < sim.count ? `On the ledge, ${reel} to hoist the rest up.` : 'Everyone into the exit.';
  }
  if (s.checkpoint) return 'Touch the yellow power source at one end of the cable and the socket at the other.';
  if (s.robots.some((r) => r.crossed)) return `On the far side, ${reel} to haul the others over. Jump to hop up the last bit.`;
  const holder = s.robots.findIndex((r, i) => r.grip !== null && sim.robotPos(i).y > 6.5);
  if (holder < 0) return `Jump off the edge and ${touch ? 'tap' : 'hold'} Grab to catch the metal beam.`;
  if (controls.players.length > 1) return 'Keep holding! Now someone swing across underneath.';
  if (controls.players[0]?.robot !== holder) return 'Run off the edge and steer left and right to swing across.';
  return touch ? "It's holding on. Tap Swap and swing the other robot across." : 'Keep holding and Swap. Then swing the other robot across.';
}

// ---------------------------------------------------------------- loop

let charging = 0;
const reeling: number[] = [];

function sounds() {
  for (const e of sim.events) {
    if (e.type === 'open') sfx.open();
    else if (e.type === 'win') sfx.win();
    else if (e.type === 'checkpoint') sfx.checkpoint();
    else sfx[e.type]();
  }
  const s = sim.s;
  if (!s.opened && s.charge > charging && s.tick % 6 === 0) sfx.charge(s.charge);
  charging = s.charge;
  s.cables.forEach((c, k) => {
    if (c.reel < (reeling[k] ?? 1) && s.tick % 5 === 0) sfx.reel();
    reeling[k] = c.reel;
  });
}

function step() {
  sim.step(demo ? demo(sim.s.tick) : controls.sample());
  view.stepped();
  if (!demo) sounds();
  for (const e of sim.events) if (e.type === 'short' || e.type === 'reboot') controls.drop(e.robot);
  if (mode === 'play' && sim.s.wonAt >= 0 && ++wonFor > 70) finish();
}

function finish() {
  const key = `best.${sim.count}`;
  const best = store.get(key);
  const time = sim.s.wonAt;
  const record = best === null || time < best;
  if (record) store.set(key, time);
  $('won-time').textContent = clock(time);
  $('won-best').textContent = record ? 'New!' : clock(best);
  $('won-flight').textContent = `${sim.s.longest.toFixed(1)} m`;
  setMode('won');
  $('again').focus();
}

let last = 0;
let acc = 0;
let hudAt = 0;

function frame(now: number) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (mode !== 'pause') {
    slow = Math.max(0, slow - dt);
    acc += dt * (slow > 0 ? 0.3 : 1);
    while (acc >= STEP) { acc -= STEP; step(); }
  }
  const markers = demo ? [] : controls.players.map((p, i) => ({ robot: p.robot, label: String(i + 1) }));
  // Before anyone joins, look at the first robot.
  const focus = mode === 'menu' ? null : controls.players.length ? controls.players.map((p) => p.robot) : [0];
  view.draw(mode === 'pause' ? 0 : dt, acc / STEP, markers, demo ? [] : controls.latch, focus);
  if (touch) drawToggles();
  if (now - hudAt > 100 && mode !== 'menu') {
    hudAt = now;
    $('clock').textContent = clock(sim.s.wonAt >= 0 ? sim.s.wonAt : sim.s.tick);
    $('flight').textContent = `Longest flight ${sim.s.longest.toFixed(1)} m`;
    if ($('map').hidden === view.zooms) show('map', view.zooms);
    const h = hint();
    if ($('hint').textContent !== h) $('hint').textContent = h;
  }
}

/** Light up Grab and Reel while they're on for the robot being driven. */
function drawToggles() {
  const p = controls.players.find((q) => q.device === 'keys1');
  const bits = p ? controls.latch[p.robot]! : 0;
  for (const b of toggles) {
    const on = String((bits & Number(b.dataset.btn)) !== 0);
    if (b.getAttribute('aria-pressed') !== on) b.setAttribute('aria-pressed', on);
  }
}
const toggles = document.querySelectorAll<HTMLElement>('#touch [data-toggle]');

// ---------------------------------------------------------------- menus

function drawCount() {
  $('count').innerHTML = [2, 3, 4, 5, 6].map((n) => `<button type="button" data-n="${n}" aria-pressed="${n === count}">${n}</button>`).join('');
  $('count-note').textContent = count === 2
    ? 'Playing alone? Pick 2 and swap between them.'
    : `Any mix of people. Swap to drive the robots nobody is using.`;
}

function pause() {
  if (mode !== 'play') return;
  const names: Record<string, string> = { keys1: 'Player 1 keys / touch', keys2: 'Arrow keys' };
  $('players').innerHTML = controls.players.map((p, i) => {
    const r = ROBOTS[p.robot]!;
    const device = names[p.device] ?? `Gamepad ${Number(p.device.slice(3)) + 1}`;
    return `<li><i style="background:#${r.color.toString(16).padStart(6, '0')}"></i>${i + 1}. ${r.name}, ${device}<button type="button" data-leave="${i}">Leave</button></li>`;
  }).join('') || '<li>Nobody has joined yet. Press any control.</li>';
  setMode('pause');
  $('resume').focus();
}

function bindMenus() {
  $('count').addEventListener('click', (e) => {
    const n = Number((e.target as HTMLElement).dataset.n);
    if (!n) return;
    count = n;
    store.set('count', n);
    drawCount();
    $('count').querySelector<HTMLElement>(`[data-n="${n}"]`)?.focus();
  });
  $('start').onclick = play;
  $('again').onclick = play;
  $('restart').onclick = play;
  $('more').onclick = toMenu;
  $('quit').onclick = toMenu;
  $('pause').onclick = pause;
  $('map').onclick = () => {
    view.overview = !view.overview;
    $('map').setAttribute('aria-pressed', String(view.overview));
  };
  const resume = () => { setMode('play'); (document.activeElement as HTMLElement | null)?.blur(); };
  $('resume').onclick = resume;
  $('mute').onclick = () => {
    audio.muted = !audio.muted;
    store.set('muted', audio.muted ? 1 : 0);
    $('mute').textContent = `Sound: ${audio.muted ? 'off' : 'on'}`;
  };
  $('players').addEventListener('click', (e) => {
    const i = (e.target as HTMLElement).dataset.leave;
    if (i === undefined) return;
    controls.leave(Number(i));
    setMode('play');
    pause();
  });
  addEventListener('keydown', (e) => {
    if (e.code !== 'Escape') return;
    if (mode === 'play') pause();
    else if (mode === 'pause') resume();
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
  $('check').onclick = () => {
    $('check-out').textContent = 'Running…';
    setTimeout(() => {
      const r = runCheck();
      const share = Math.max(1, Math.round(frameShare(r.msPerStep) * 100));
      $('check-out').textContent = r.ok
        ? `In sync (${r.hash}). Six robots use ${share}% of each frame.`
        : `Out of sync: got ${r.hash}. Please report this browser.`;
    }, 50);
  };
}

function bindTouch() {
  const el = $('touch');
  // Tracks which button each finger is on, so a thumb can slide between buttons.
  const on = new Map<number, HTMLElement>();
  const lift = (id: number) => {
    const b = on.get(id);
    if (!b) return;
    on.delete(id);
    if ('toggle' in b.dataset) return;
    b.classList.remove('on');
    if (b.dataset.btn !== 'swap') controls.release('keys1', Number(b.dataset.btn));
  };
  const move = (e: PointerEvent) => {
    const b = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('#touch [data-btn]') ?? null;
    if (b === (on.get(e.pointerId) ?? null)) return;
    lift(e.pointerId);
    if (!b) return;
    on.set(e.pointerId, b);
    if ('toggle' in b.dataset) { controls.toggle('keys1', Number(b.dataset.btn)); return; }
    b.classList.add('on');
    controls.press('keys1', b.dataset.btn === 'swap' ? 'swap' : Number(b.dataset.btn));
  };
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    (e.target as Element).releasePointerCapture?.(e.pointerId);
    move(e);
  });
  el.addEventListener('pointermove', (e) => { if (on.has(e.pointerId)) move(e); });
  addEventListener('pointerup', (e) => lift(e.pointerId));
  addEventListener('pointercancel', (e) => lift(e.pointerId));
  el.addEventListener('contextmenu', (e) => e.preventDefault());
}

/** Development only: watch a recorded list of button presses. */
if (import.meta.env.DEV) {
  Object.assign(window, {
    replay(robots: number, log: number[][]) {
      count = robots;
      play();
      demo = (t) => log[t] ?? Array<number>(robots).fill(0);
    },
  });
}

async function boot() {
  audio.muted = store.get('muted') === 1;
  $('mute').textContent = `Sound: ${audio.muted ? 'off' : 'on'}`;
  drawCount();
  bindMenus();
  bindTouch();
  // A short slow-motion beat after a swap gives a lone player time to catch the other robot.
  controls.onSwap = () => { sfx.swap(); if (controls.players.length === 1) slow = 0.45; };
  controls.onJoin = () => sfx.plug();
  await Promise.all([initPhysics(), view.init($('stage')), document.fonts?.load('700 15px "Chakra Petch"').catch(() => {})]);
  toMenu();
  const start = $<HTMLButtonElement>('start');
  start.disabled = false;
  start.textContent = 'Play';
  requestAnimationFrame((t) => { last = t; frame(t); });
}

boot().catch((e: unknown) => {
  console.error(e);
  $('start').textContent = "This browser can't run the game";
  $('count-note').textContent = 'It needs WebGL and WebAssembly. Try an up-to-date Chrome, Firefox, Safari or Edge.';
});
