# Contributing to gamecraft-studio

Contributions are welcome — new game presets, economy diagnostics, progression curves, and engine exporters.

## Principles

- **Zero runtime dependencies.** Keep everything in standard ESM Node.js (Node 20+).
- **Deterministic math.** All stochastic simulation must flow through the seeded `mulberry32` PRNG so CI audits are reproducible.
- **Verify changes.** Add or update tests in `test/run.mjs` and run `npm test` before opening a pull request.

## Local Development

```bash
git clone https://github.com/AI-GrandFather/gamecraft-studio.git
cd gamecraft-studio
npm test
npm run studio
```
