# Online Race Mode Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Two to four friends create/join a room, each picks any car, and they race in real time on the same seeded road, on a new extra-wide Race road.

**Architecture:** The world is deterministic from `(landscape, seed, roadMode, roadWidth)`, so only the host's start message is shared. Each client simulates its own car and streams its pose at 20 Hz through a Bun WebSocket relay (`server/race.ts`). Remote cars are drawn with the repo's own `createVehicleModel` + `dressVehicle` (`src/game/rival.ts`) and can be bumped into (box collision copied from traffic). Race logic lives in `src/race.ts` (`RaceClient` + `useRace`). UI is in `src/components/RacePanel.tsx`.

**Tech Stack:** Bun 1.4 (`Bun.serve` WebSocket), React 19, Three.js 0.187, Vite 8 (dev proxy `/ws` -> 3003).

**Spec:** user request (chat): Forza-style online racing, wider roads, 2 players real time, choose any car, create/join rooms. Do not change car logic, scenery or car graphics. Only widen the road. Do not push.

## Global Constraints

- No git push. No changes to car physics, scenes or car graphics beyond the new `race` road width.
- No new dependencies.
- No code comments, no em dash (repo AGENTS.md).
- Room size max 4, room code 4 chars `[A-Z2-9]`, names max 16 chars.

## Review Focus

- Peer sends garbage JSON or a bad pose: client must ignore it (`decodePose` returns null, `cleanLook` falls back to defaults).
- Peer leaves mid-race: their rival car is removed and standings update.
- Host leaves: server promotes the next member to host (`gone.host`).
- Server not running: lobby shows "Could not reach the race server".
- Window loses focus mid-race: the engine must not auto-pause (`engine.racing` skips `rest()`).

---

### Task 1: Race road width (DONE)

**Files:** Modify `src/game/road.ts`, `src/components/options.ts`, `src/game/road-width.test.ts`

- [x] Add `'race'` to `roadWidths`, `race: roadway(9, 1.3, 4)`, plus an option entry labelled "Race".
- [ ] Extend `road-width.test.ts`: `expect(roadways.race.halfWidth).toBe(9)`. Run `bun test src/game/road-width.test.ts`, expect PASS.

### Task 2: Relay server (DONE, verify)

**Files:** Create `server/race.ts`, `server/race.test.ts`

**Produces:** WS `/ws`. Client->server `{t:'create',name}`, `{t:'join',code,name}`, `{t:'leave'}`, anything else relayed to the room with `from`. Server->client `joined{code,id,host,peers}`, `peer{id,name}`, `gone{id,host}`, `error{message}`.

- [ ] Write `server/race.test.ts`: start the server on a random port, connect two sockets, create + join, assert `joined.peers.length === 2`, a relayed `{t:'pose'}` arrives with `from`, closing the host gives `gone.host === second id`, joining `ZZZZ` gives `error`.
- [ ] Run `bun test server/race.test.ts`, expect PASS.

### Task 3: Rival car + engine hooks (DONE, verify)

**Files:** Create `src/game/rival.ts`, `src/game/rival.test.ts`. Modify `src/game/engine.ts` (`racing`, `gridHold`, `rivals`, `onFrame`).

**Produces:** `encodePose(body, braking): number[]`, `decodePose(unknown): number[] | null`, `cleanLook(unknown): Look`, `lookOf(Settings): Look`, `sameLook`, `class RivalCar`, `gantry(world, s, label)`.

- [ ] `rival.test.ts`: `decodePose` rejects `'x'`, `[1,2]`, `[NaN,...9]` and accepts `encodePose` output; `cleanLook({vehicle:'bogus', color:'red'})` equals `lookOf(defaults)`.
- [ ] Run `bun test src/game/rival.test.ts`, expect PASS.

### Task 4: Race client + UI (IN PROGRESS)

**Files:** `src/race.ts`, `src/components/RacePanel.tsx`, `src/Drive.tsx`, `src/styles.css`, `vite.config.ts`, `package.json`

- [ ] Append `.race-*` styles (panel, hud, countdown, results) to `src/styles.css` using existing CSS vars.
- [ ] Run `bun run check` (tsr + tsc), expect no errors. Run `bun run lint`, fix.

### Task 5: End-to-end check in two browser tabs

- [ ] `bun run race:server` (3003) + `bun run dev` (3002).
- [ ] Tab A: Race a friend, create room. Tab B: join with the code. Both see 2 drivers.
- [ ] Host starts: both tabs get the Race road, a START/FINISH gantry, a 5 s countdown, and see the other car with a name tag moving.
- [ ] Drive to finish (2 km): the results panel lists both times.

### Task 6: Docs

- [ ] Add a "Race a friend online" section to `README.md`: commands `bun run race` (build + serve on 3003) and dev setup, plus how to share with a friend (LAN IP, or a tunnel such as `cloudflared tunnel --url http://localhost:3003`).
