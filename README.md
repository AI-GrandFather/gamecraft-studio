# gamecraft-studio

[![CI](https://github.com/AI-GrandFather/gamecraft-studio/actions/workflows/ci.yml/badge.svg)](https://github.com/AI-GrandFather/gamecraft-studio/actions/workflows/ci.yml)
[![Node](https://img.shields.io/badge/node-%3E%3D20.0.0-brightgreen)](https://nodejs.org/)
[![Dependencies](https://img.shields.io/badge/dependencies-0-blue)](./package.json)
[![npm](https://img.shields.io/npm/v/gamecraft-studio)](https://www.npmjs.com/package/gamecraft-studio)
[![License: MIT](https://img.shields.io/badge/license-MIT-yellow.svg)](./LICENSE)

**Local-first Indie Game Design, Monte Carlo Economy Simulator & LiveOps Balance Engine.**

Simulate 1,000–10,000 F2P, Minnow, Dolphin, and Whale players across 30+ days in milliseconds. Catch currency inflation, F2P paywall cliffs, unrecoverable resource deadlocks, and skewed gacha pity math *before* you ship — then export validated configs straight to **Unity C#**, **Godot 4**, **TypeScript**, or a **Markdown Game Design Document**.

- **Zero external npm dependencies** (pure ESM Node.js 20+)
- **Deterministic seeded PRNG** (`mulberry32`) for reproducible CI balance audits
- **Exact Markov-chain pity EV math** verified against Monte Carlo sampling
- **Interactive local Web Studio** (`http://localhost:3860`) with live sliders & inline SVG charts
- **3 production-ready presets**: `puzzle-crush`, `merge-story`, and `idle-dungeon`

---

![Terminal demo of gamecraft-studio](docs/demo.svg)

Run it without cloning or installing (Node.js 20 or newer):

```bash
npx gamecraft-studio sim puzzle-crush
```

[What changed in the latest version](CHANGELOG.md)

## Quick Start

```bash
git clone https://github.com/AI-GrandFather/gamecraft-studio.git
cd gamecraft-studio

# Run the test suite
npm test

# Simulate 5,000 players over 30 days on the Match-3 preset
node bin/gamecraft.mjs sim puzzle-crush --players 5000 --days 30 --seed 42

# Launch the interactive local Web Studio (http://127.0.0.1:3860)
node bin/gamecraft.mjs studio
```

---

## CLI Commands

### 1. Run a Monte Carlo Simulation
```bash
node bin/gamecraft.mjs sim puzzle-crush --players 5000 --days 30 --seed 42
node bin/gamecraft.mjs sim ./my-game.json --json > report.json
```

### 2. CI Balance Audit (non-zero exit code on deadlocks or critical failures)
```bash
node bin/gamecraft.mjs audit ./my-game.json --players 3000 --days 30
```
Exits with status `1` when any player hits an unrecoverable resource deadlock or when overall balance health is `FAIL`.

### 3. Parameter Sensitivity Sweep
Find the optimal balance zone for any nested economy parameter:
```bash
node bin/gamecraft.mjs sweep puzzle-crush \
  --param progression.difficultySlope \
  --from 0.002 --to 0.010 --steps 5

node bin/gamecraft.mjs sweep idle-dungeon \
  --param sinks.hero_upgrade.baseCost \
  --from 150 --to 450 --steps 5
```

### 4. Export to Unity, Godot 4, TypeScript, or GDD Markdown
```bash
node bin/gamecraft.mjs export puzzle-crush --format unity --out ./out/unity
node bin/gamecraft.mjs export merge-story  --format godot --out ./out/godot
node bin/gamecraft.mjs export idle-dungeon --format ts    --out ./out/ts
node bin/gamecraft.mjs export puzzle-crush --format gdd   --out ./out/docs
```

### 5. Interactive Local Web Studio
```bash
node bin/gamecraft.mjs studio --port 3860
```
Open `http://127.0.0.1:3860` to adjust faucet multipliers, difficulty slopes, energy regen rates, gacha pity thresholds, and F2P cohort mix in real time with 4 inline SVG charts:
1. **Currency Inflation & Supply/Sink Curve**
2. **Level Stuck-Rate Heatmap & F2P Win Rate** (red bars highlight paywall cliffs)
3. **Cohort Progression (P10 / P50 / P90)**
4. **Faucet vs Sink Breakdown**

---

## Built-In Presets

| Preset | Genre | Scope | Highlights |
| --- | --- | --- | --- |
| `puzzle-crush` | Match-3 / Block Puzzle | 100 levels | Sawtooth difficulty with boss spikes every 10 levels, regenerating lives, +5 move revives, boosters, lucky wheel pity |
| `merge-story` | Merge-2 Narrative | 50 chapters | Energy regen + generator upgrades, logistic curve, chapter milestone chests, mystery supply crates |
| `idle-dungeon` | Idle / Incremental RPG | 120 stages | Exponential upgrade cost scaling, prestige shard resets, 60-pull mythic gear banner with soft pity at pull 40 |

---

## Architecture

```text
gamecraft-studio/
├── bin/
│   └── gamecraft.mjs       # CLI entrypoint (sim, audit, sweep, export, studio, presets)
├── src/
│   ├── schema.mjs          # Declarative validator, level curve resolver, exact Markov pity EV
│   ├── simulator.mjs       # Seeded Mulberry32 Monte Carlo engine, diagnostics, parameter sweep
│   ├── presets.mjs         # 3 built-in game presets + JSON config loader
│   ├── exporters.mjs       # Unity C# ScriptableObject, Godot 4 Resource, TypeScript, GDD Markdown
│   ├── server.mjs          # Zero-dependency local HTTP studio server + REST API
│   └── studio-client.js    # Self-contained dark UI + inline SVG chart renderers
└── test/
    └── run.mjs             # 12 end-to-end & mathematical convergence tests
```

---

## Drop-Table Pity Math

Rather than approximating pity timers with heuristics, `computeDropTableEV` solves the exact stationary distribution of the discrete Markov chain over pity counter states $s \in \{0, \dots, T-1\}$ (supporting both soft-pity linear ramps and hard-pity guarantees):

$$E[\text{pulls to guaranteed}] = \sum_{s=0}^{T-1} \prod_{k=0}^{s-1} (1 - p_k)$$

`test/run.mjs` verifies this closed-form expectation against 120,000 Monte Carlo pulls to within 2% relative error.

---

## License

MIT © 2026 [Mian Muhammad Athar](https://atharbuilds.com)
