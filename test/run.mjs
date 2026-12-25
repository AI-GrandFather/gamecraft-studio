import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import {
  validateSchema,
  normalizeSchema,
  resolveLevel,
  computeDropTableEV,
  applyParamOverride,
} from "../src/schema.mjs";
import { PRESETS, getPreset, listPresets } from "../src/presets.mjs";
import {
  mulberry32,
  rollDropTable,
  simulateEconomy,
  sweepParameter,
} from "../src/simulator.mjs";
import {
  exportUnity,
  exportGodot,
  exportTypeScript,
  exportGDD,
  writeExport,
} from "../src/exporters.mjs";
import { startStudioServer, renderStudioHtml } from "../src/server.mjs";

const CLI_PATH = resolve(new URL("../bin/gamecraft.mjs", import.meta.url).pathname);

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  [FAIL] ${name}`);
    console.error("   ", err.stack || err.message);
    failed++;
  }
}

console.log("Running gamecraft-studio test suite...\n");

await test("1. Schema validates all 3 built-in presets cleanly", () => {
  const list = listPresets();
  assert.equal(list.length, 3);
  for (const p of list) {
    const cfg = getPreset(p.id);
    const check = validateSchema(cfg);
    assert.equal(check.valid, true, `Preset ${p.id} invalid: ${check.errors.join(", ")}`);
    const norm = normalizeSchema(cfg);
    assert.equal(norm.meta.id, p.id);
  }
});

await test("2. Schema rejects invalid configs with specific error messages", () => {
  const bad = {
    meta: { name: "" },
    currencies: [],
    progression: { maxLevel: 0, baseWinRate: 2, difficultySlope: -1 },
    faucets: "nope",
    sinks: [],
    cohorts: [],
  };
  const check = validateSchema(bad);
  assert.equal(check.valid, false);
  assert.ok(check.errors.length >= 5);
});

await test("3. Deterministic seeded runs (mulberry32 + simulateEconomy)", () => {
  const cfg = getPreset("puzzle-crush");
  const runA = simulateEconomy(cfg, { players: 1200, days: 20, seed: 1337 });
  const runB = simulateEconomy(cfg, { players: 1200, days: 20, seed: 1337 });
  const runC = simulateEconomy(cfg, { players: 1200, days: 20, seed: 9999 });

  assert.deepEqual(runA.summary, runB.summary);
  assert.deepEqual(runA.cohorts, runB.cohorts);
  assert.notEqual(runA.summary.totalRevenueUsd, runC.summary.totalRevenueUsd);
});

await test("4. Deadlock detector flags broken economy with 0-regen & 0-free-faucet retry currency", () => {
  const broken = getPreset("puzzle-crush");
  broken.currencies = broken.currencies.map((c) =>
    c.id === "lives" ? { ...c, initial: 2, regenPerHour: 0 } : c
  );
  broken.faucets = broken.faucets.filter((f) => f.currency !== "lives");
  broken.sinks = broken.sinks.filter((s) => s.trigger !== "energy_refill");

  const sim = simulateEconomy(broken, { players: 600, days: 10, seed: 42 });
  assert.ok(sim.summary.deadlockedPlayers > 0, "Expected deadlocked players > 0");
  assert.equal(sim.summary.overallStatus, "FAIL");
  const diag = sim.diagnostics.find((d) => d.code === "DEADLOCK");
  assert.equal(diag?.status, "FAIL");
});

await test("5. Inflation detector flags severe soft-currency oversupply", () => {
  const inflated = getPreset("puzzle-crush");
  inflated.faucets = inflated.faucets.map((f) =>
    f.currency === "coins" ? { ...f, amount: f.amount * 20 } : f
  );
  inflated.progression.winReward.coins = 2500;

  const sim = simulateEconomy(inflated, { players: 800, days: 15, seed: 42 });
  assert.ok(sim.summary.softSupplySinkRatio > 2.4, `Expected ratio > 2.4, got ${sim.summary.softSupplySinkRatio}`);
  const diag = sim.diagnostics.find((d) => d.code === "INFLATION");
  assert.equal(diag?.status, "FAIL");
});

await test("6. Exact Markov-chain pity EV converges with 120,000 Monte Carlo pulls", () => {
  const cfg = normalizeSchema(getPreset("idle-dungeon"));
  const table = cfg.dropTables[0];
  const exact = computeDropTableEV(table);

  assert.ok(exact.pityAdjustedEV > exact.baseEV, "Pity should increase EV above base EV");
  assert.ok(exact.expectedPullsToGuaranteed < table.pity.threshold, "Expected pulls must be < hard pity");

  const rng = mulberry32(2026);
  const N = 120000;
  let pityState = 0;
  let sumVal = 0;
  let legCount = 0;
  for (let i = 0; i < N; i++) {
    const res = rollDropTable(table, pityState, rng);
    pityState = res.nextPityState;
    sumVal += res.entry.value;
    if (res.entry.rarity === "legendary") legCount++;
  }

  const empiricalEV = sumVal / N;
  const relErr = Math.abs(empiricalEV - exact.pityAdjustedEV) / exact.pityAdjustedEV;
  assert.ok(
    relErr < 0.02,
    `Empirical EV (${empiricalEV.toFixed(3)}) diverged from exact Markov EV (${exact.pityAdjustedEV.toFixed(3)}), relErr=${relErr.toFixed(4)}`
  );

  const empiricalLegRate = legCount / N;
  const exactLegRate = 1 / exact.expectedPullsToGuaranteed;
  assert.ok(
    Math.abs(empiricalLegRate - exactLegRate) < 0.0025,
    `Legendary rate mismatch: empirical=${empiricalLegRate.toFixed(5)} vs exact=${exactLegRate.toFixed(5)}`
  );
});

await test("7. Sensitivity sweep explores parameter range and picks optimal point", () => {
  const cfg = getPreset("merge-story");
  const sweep = sweepParameter(cfg, {
    param: "progression.difficultySlope",
    from: 0.003,
    to: 0.018,
    steps: 4,
    players: 500,
    days: 14,
    seed: 7,
  });
  assert.equal(sweep.points.length, 4);
  assert.equal(sweep.points[0].value, 0.003);
  assert.equal(sweep.points[3].value, 0.018);
  assert.ok(sweep.optimal && typeof sweep.optimal.healthScore === "number");
});

await test("8. Dot-path applyParamOverride works on nested arrays and virtual multipliers", () => {
  const cfg = getPreset("puzzle-crush");
  const m1 = applyParamOverride(cfg, "sinks.revive.baseCost", 500);
  assert.equal(m1.sinks.find((s) => s.id === "revive").baseCost, 500);
  const m2 = applyParamOverride(cfg, "faucetMultiplier", 2);
  assert.equal(m2.faucets[0].amount, cfg.faucets[0].amount * 2);
});

await test("9. All 4 exporters (unity, godot, ts, gdd) produce valid structured outputs", async () => {
  const cfg = getPreset("puzzle-crush");
  const unity = exportUnity(cfg);
  assert.equal(unity.length, 2);
  assert.ok(unity[0].name.endsWith(".cs"));
  assert.ok(unity[0].content.includes("ScriptableObject"));
  assert.ok(JSON.parse(unity[1].content).gameId === "puzzle-crush");

  const godot = exportGodot(cfg);
  assert.equal(godot.length, 2);
  assert.ok(godot[0].content.includes("extends Resource"));
  assert.ok(godot[0].content.includes("static func from_json"));

  const ts = exportTypeScript(cfg);
  assert.equal(ts.length, 1);
  assert.ok(ts[0].content.includes("export const ECONOMY_CONFIG"));
  assert.ok(ts[0].content.includes("export const DROP_TABLE_EXACT_EV"));

  const gdd = exportGDD(cfg);
  assert.equal(gdd.length, 1);
  assert.ok(gdd[0].content.includes("# Puzzle Crush — Game Economy Design Document"));
  assert.ok(gdd[0].content.includes("## 5. Monte Carlo Balance Audit"));

  const tmp = mkdtempSync(join(tmpdir(), "gamecraft-exp-"));
  try {
    const written = await writeExport(cfg, { format: "unity", outDir: tmp });
    assert.equal(written.length, 2);
    assert.ok(readFileSync(written[0], "utf8").includes("class PuzzleCrushEconomyConfig"));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

await test("10. Level curve resolver supports linear, logistic, sawtooth, and exponential", () => {
  for (const curve of ["linear", "logistic", "sawtooth", "exponential"]) {
    const cfg = normalizeSchema({
      ...getPreset("puzzle-crush"),
      progression: { ...getPreset("puzzle-crush").progression, difficultyCurve: curve },
    });
    const l1 = resolveLevel(cfg, 1);
    const l50 = resolveLevel(cfg, 50);
    assert.ok(l1.winRate >= l50.winRate, `Curve ${curve}: L1 (${l1.winRate}) should be >= L50 (${l50.winRate})`);
  }
});

await test("11. CLI commands: presets, sim --json, sweep --json, export, and audit exit code on deadlock", () => {
  const presetsOut = execFileSync(process.execPath, [CLI_PATH, "presets"], { encoding: "utf8" });
  assert.ok(presetsOut.includes("puzzle-crush"));
  assert.ok(presetsOut.includes("merge-story"));
  assert.ok(presetsOut.includes("idle-dungeon"));

  const simOut = execFileSync(
    process.execPath,
    [CLI_PATH, "sim", "puzzle-crush", "--players", "400", "--days", "10", "--seed", "42", "--json"],
    { encoding: "utf8" }
  );
  const simJson = JSON.parse(simOut);
  assert.equal(simJson.meta.players, 400);
  assert.equal(simJson.daily.length, 10);

  const sweepOut = execFileSync(
    process.execPath,
    [
      CLI_PATH,
      "sweep",
      "idle-dungeon",
      "--param",
      "sinks.hero_upgrade.baseCost",
      "--from",
      "150",
      "--to",
      "450",
      "--steps",
      "3",
      "--players",
      "300",
      "--days",
      "10",
      "--json",
    ],
    { encoding: "utf8" }
  );
  const sweepJson = JSON.parse(sweepOut);
  assert.equal(sweepJson.points.length, 3);

  const tmp = mkdtempSync(join(tmpdir(), "gamecraft-cli-"));
  try {
    // Export via CLI
    execFileSync(process.execPath, [CLI_PATH, "export", "merge-story", "--format", "ts", "--out", tmp]);
    assert.ok(readFileSync(join(tmp, "game-economy.ts"), "utf8").includes("ECONOMY_CONFIG"));

    // Audit broken economy fixture -> must exit with code 1
    const broken = getPreset("puzzle-crush");
    broken.currencies = broken.currencies.map((c) =>
      c.id === "lives" ? { ...c, initial: 1, regenPerHour: 0 } : c
    );
    broken.faucets = broken.faucets.filter((f) => f.currency !== "lives");
    broken.sinks = broken.sinks.filter((s) => s.trigger !== "energy_refill");
    const brokenPath = join(tmp, "broken.json");
    writeFileSync(brokenPath, JSON.stringify(broken));

    const auditRes = spawnSync(
      process.execPath,
      [CLI_PATH, "audit", brokenPath, "--players", "300", "--days", "7", "--json"],
      { encoding: "utf8" }
    );
    assert.equal(auditRes.status, 1, `Expected audit exit code 1 on deadlocked economy, got ${auditRes.status}`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

await test("12. Studio HTTP server endpoints & inline <script> JS syntax check via new Function", async () => {
  const html = renderStudioHtml();
  const match = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(match && match[1], "Studio HTML must contain inline <script>");
  // Parse inline JS strictly with new Function (throws SyntaxError on any bad escaping/syntax)
  assert.doesNotThrow(() => new Function(match[1]), "Inline studio JS failed syntax check");

  const { server, url } = await startStudioServer({ port: 0, host: "127.0.0.1" });
  try {
    const rHome = await fetch(url + "/");
    assert.equal(rHome.status, 200);
    const homeText = await rHome.text();
    assert.ok(homeText.includes("GameCraft"));

    const rPresets = await fetch(url + "/api/presets");
    assert.equal(rPresets.status, 200);
    const presetsJson = await rPresets.json();
    assert.equal(presetsJson.presets.length, 3);

    const rSim = await fetch(url + "/api/simulate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ preset: "puzzle-crush", players: 300, days: 10, seed: 42 }),
    });
    assert.equal(rSim.status, 200);
    const simJson = await rSim.json();
    assert.equal(simJson.meta.configId, "puzzle-crush");

    const rExp = await fetch(url + "/api/export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ preset: "merge-story", format: "godot" }),
    });
    assert.equal(rExp.status, 200);
    const expJson = await rExp.json();
    assert.equal(expJson.files.length, 2);
  } finally {
    await new Promise((res) => server.close(res));
  }
});

console.log(`\nTest summary: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
