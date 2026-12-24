# Live Wire

A co-op physics puzzle game for 1–6 players that runs in the browser. Small robots are joined by a
stretchy power cable, and it is also their only tool: swing on it, haul each other up, slingshot, and
complete circuits.

This is the **feel prototype**: one test room, playable alone or together on one device. Online play
comes later.

## Run it

```sh
npm install
npm run dev     # play at http://localhost:5173
npm test        # physics, rules, input and sync tests
npm run build   # static site in dist/
```

## Controls

| Action | Player 1 | Player 2 | Gamepad |
|---|---|---|---|
| Move | A D | ← → | Stick |
| Jump | W / Space | ↑ | A |
| Grab metal (hold) | S | ↓ | X / RT |
| Reel cable in (hold) | E | . | B / LT |
| Plug / unplug | Q | , | Y |
| Swap robot | Tab | / | LB |

Phones and tablets get on-screen buttons, placed clear of the room. There, Grab and Reel are tap-on,
tap-off. On small screens the camera zooms in and follows you, and the corner button shows the whole
room. A robot you swap away from keeps holding and reeling until
you come back, which is how one person can play both ends of the cable.

## Publish to GitHub Pages

`.github/workflows/deploy.yml` runs on every push to `main` and to the current development branch:
`npm ci` → `npm test` → `npm run build` → publishes `dist/` to the **`gh-pages`** branch. That branch
is overwritten every time, so never edit it by hand.

One-time setup: **Settings → Pages → Build and deployment → Deploy from a branch → `gh-pages` / `(root)`**.

## Where things are

| Path | What it is |
|---|---|
| `src/sim/sim.ts` | The simulation. Feel settings are in `TUNE` at the top |
| `src/sim/room.ts` | The test room, as plain data |
| `src/sim/check.ts` | The sync check: every browser must produce the same fingerprint |
| `src/input/controls.ts` | Keyboard, gamepad and touch input, joining and swapping |
| `src/view/view.ts` | Drawing |
| `test/solve.ts` | A scripted player that finishes the room alone |

Online play will send only button presses, so every browser has to calculate identical physics. Code in
`src/sim` must not use `Math.random`, `Math.sin` or anything else that varies between browsers. If you
change the simulation on purpose, `npm test` prints the new fingerprint to put in `check.ts`.
