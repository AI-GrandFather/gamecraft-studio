#!/usr/bin/env node
import { loadConfig, listPresets } from "../src/presets.mjs";
import { simulateEconomy, sweepParameter } from "../src/simulator.mjs";
import { writeExport } from "../src/exporters.mjs";
import { startStudioServer } from "../src/server.mjs";

const VERSION = "1.1.0";

function printHelp() {
  console.log(`gamecraft-studio v${VERSION} — Indie Game Economy Simulator & LiveOps Balance Engine

Usage:
  gamecraft sim <preset-or-file> [--players 5000] [--days 30] [--seed 42] [--json]
  gamecraft audit <preset-or-file> [--players 3000] [--days 30] [--seed 42] [--json]
  gamecraft sweep <preset-or-file> --param <path> --from <n> --to <n> --steps <k> [--players 2000] [--days 30] [--seed 42] [--json]
  gamecraft export <preset-or-file> --format unity|godot|ts|gdd --out <dir>
  gamecraft studio [--port 3860] [--host 127.0.0.1]
  gamecraft presets

Presets: puzzle-crush, merge-story, idle-dungeon`);
}

function parseFlags(args) {
  const flags = {};
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = args[i + 1];
      if (!next || next.startsWith("--")) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i++;
      }
    } else {
      positional.push(a);
    }
  }
  return { flags, positional };
}

function printSimReport(sim) {
  const s = sim.summary;
  console.log(`\n=== ${sim.meta.configName} (${sim.meta.genre}) ===`);
  console.log(
    `Simulated ${sim.meta.players.toLocaleString()} players × ${sim.meta.days} days (seed ${sim.meta.seed}) in ${sim.meta.durationMs}ms`
  );
  console.log(`Status: ${s.overallStatus} | Health Score: ${s.healthScore}/100`);
  console.log(
    `Economy-only retention: D1 ${(s.d1Retention * 100).toFixed(1)}% | D7 ${(s.d7Retention * 100).toFixed(1)}% | D30 ${(s.d30Retention * 100).toFixed(1)}%`
  );
  console.log(
    `Soft (${sim.meta.softCurrencyName}) Supply/Sink: ${s.softSupplySinkRatio}x | Deadlocks: ${s.deadlockedPlayers} (${(s.deadlockRate * 100).toFixed(2)}%) | ARPU: $${s.arpuUsd.toFixed(2)}`
  );
  console.log("\nDiagnostics:");
  for (const d of sim.diagnostics) {
    console.log(`  [${d.status}] ${d.title}: ${d.detail}`);
  }
  console.log("\nCohorts:");
  for (const c of sim.cohorts) {
    console.log(
      `  - ${c.name.padEnd(16)} n=${String(c.players).padStart(4)} | D7=${(c.retentionD7 * 100).toFixed(1).padStart(5)}% | Lvl P10/P50/P90=${c.levelP10}/${c.levelP50}/${c.levelP90} | ARPU=$${c.arpuUsd.toFixed(2)}`
    );
  }
  if (sim.dropTables.length > 0) {
    console.log("\nDrop Tables:");
    for (const dt of sim.dropTables) {
      console.log(
        `  - ${dt.name}: pulls=${dt.pulls}, exactPityEV=${dt.exactPityEV}, empiricalEV=${dt.empiricalEV ?? "n/a"}, fairness=${dt.fairnessScore}/100`
      );
    }
  }
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv.includes("--help") || argv.includes("-h")) {
    printHelp();
    process.exit(0);
  }
  if (argv.includes("--version") || argv.includes("-v")) {
    console.log(VERSION);
    process.exit(0);
  }

  const [cmd, ...rest] = argv;
  const { flags, positional } = parseFlags(rest);

  if (cmd === "presets") {
    for (const p of listPresets()) {
      console.log(`${p.id.padEnd(15)} ${p.name} (${p.genre}, ${p.maxLevel} levels)`);
    }
    return;
  }

  if (cmd === "studio") {
    const port = Number(flags.port ?? 3860);
    const host = String(flags.host ?? "127.0.0.1");
    const { url } = await startStudioServer({ port, host });
    console.log(`GameCraft Studio running at ${url}`);
    return;
  }

  const target = positional[0];
  if (!target) {
    console.error(`Missing <preset-or-file> argument for "${cmd}".`);
    process.exit(2);
  }

  const config = await loadConfig(target);

  if (cmd === "sim" || cmd === "audit") {
    const sim = simulateEconomy(config, {
      players: Number(flags.players ?? (cmd === "audit" ? 3000 : 5000)),
      days: Number(flags.days ?? 30),
      seed: Number(flags.seed ?? 42),
    });

    if (flags.json) {
      console.log(JSON.stringify(sim, null, 2));
    } else {
      printSimReport(sim);
    }

    if (cmd === "audit" && (sim.summary.overallStatus === "FAIL" || sim.summary.deadlockedPlayers > 0)) {
      process.exit(1);
    }
    return;
  }

  if (cmd === "sweep") {
    if (!flags.param || flags.from == null || flags.to == null) {
      console.error("sweep requires --param <path> --from <n> --to <n> [--steps <k>]");
      process.exit(2);
    }
    const result = sweepParameter(config, {
      param: String(flags.param),
      from: Number(flags.from),
      to: Number(flags.to),
      steps: Number(flags.steps ?? 5),
      players: Number(flags.players ?? 2000),
      days: Number(flags.days ?? 30),
      seed: Number(flags.seed ?? 42),
    });

    if (flags.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(`\n=== Sensitivity Sweep: ${result.param} (${result.from} -> ${result.to}, ${result.steps} steps) ===`);
      for (const pt of result.points) {
        const mark = pt.value === result.optimal.value ? " <-- OPTIMAL" : "";
        console.log(
          `  val=${String(pt.value).padEnd(8)} | health=${String(pt.healthScore).padStart(3)} (${pt.overallStatus}) | ratio=${pt.softSupplySinkRatio.toFixed(2)}x | D7=${(pt.d7Retention * 100).toFixed(1)}% | cliffs=${pt.paywallCliffCount} | deadlocks=${(pt.deadlockRate * 100).toFixed(1)}%${mark}`
        );
      }
    }
    return;
  }

  if (cmd === "export") {
    const format = String(flags.format || "gdd");
    const outDir = String(flags.out || `./export-${format}`);
    const written = await writeExport(config, { format, outDir });
    console.log(`Exported ${format} files:`);
    for (const p of written) console.log(`  - ${p}`);
    return;
  }

  console.error(`Unknown command "${cmd}". Run "gamecraft --help".`);
  process.exit(2);
}

main().catch((err) => {
  console.error("Error:", err.message || err);
  process.exit(1);
});
