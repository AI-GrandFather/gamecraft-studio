import http from "node:http";
import { readFileSync } from "node:fs";
import { PRESETS, listPresets } from "./presets.mjs";
import { simulateEconomy, sweepParameter } from "./simulator.mjs";
import { generateExportFiles } from "./exporters.mjs";

const CLIENT_JS = readFileSync(new URL("./studio-client.js", import.meta.url), "utf8");

export function renderStudioHtml() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>GameCraft Studio — Local Monte Carlo Economy Simulator</title>
  <style>
    :root {
      --bg: #0b1120;
      --panel: #111827;
      --border: #1f2937;
      --text: #e2e8f0;
      --muted: #94a3b8;
      --accent: #38bdf8;
      --pass: #22c55e;
      --warn: #f59e0b;
      --fail: #ef4444;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.45;
    }
    header {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 14px 22px;
      border-bottom: 1px solid var(--border);
      background: #0f172a;
    }
    header h1 { margin: 0; font-size: 18px; letter-spacing: -0.01em; }
    header h1 span { color: var(--accent); }
    .status { font-size: 12px; color: var(--muted); }
    .layout {
      display: grid;
      grid-template-columns: 300px 1fr;
      gap: 16px;
      padding: 16px 22px 32px;
      max-width: 1440px;
      margin: 0 auto;
    }
    @media (max-width: 960px) {
      .layout { grid-template-columns: 1fr; }
    }
    .panel {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 14px 16px;
    }
    .panel h2 {
      margin: 0 0 12px;
      font-size: 13px;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--muted);
    }
    .control { margin-bottom: 13px; }
    .control label {
      display: flex;
      justify-content: space-between;
      font-size: 12.5px;
      margin-bottom: 4px;
    }
    .control label span { color: var(--accent); font-variant-numeric: tabular-nums; }
    select, input[type="range"] { width: 100%; }
    select {
      background: #0b1120;
      color: var(--text);
      border: 1px solid #334155;
      border-radius: 6px;
      padding: 7px 9px;
      font-size: 13px;
    }
    .btn-row { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
    button {
      background: #1e293b;
      color: var(--text);
      border: 1px solid #334155;
      border-radius: 6px;
      padding: 7px 11px;
      font-size: 12.5px;
      cursor: pointer;
    }
    button:hover { border-color: var(--accent); color: #fff; }
    button.primary { background: #0284c7; border-color: #0284c7; color: #fff; font-weight: 600; }
    .kpis {
      display: grid;
      grid-template-columns: repeat(5, minmax(0, 1fr));
      gap: 10px;
      margin-bottom: 14px;
    }
    @media (max-width: 1100px) { .kpis { grid-template-columns: repeat(2, 1fr); } }
    .kpi {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 10px 12px;
    }
    .kpi .label { font-size: 11px; color: var(--muted); text-transform: uppercase; }
    .kpi .val { font-size: 17px; font-weight: 700; margin-top: 4px; font-variant-numeric: tabular-nums; }
    .charts {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 14px;
      margin-bottom: 14px;
    }
    @media (max-width: 1100px) { .charts { grid-template-columns: 1fr; } }
    .chart-svg { width: 100%; height: auto; display: block; }
    .badge {
      display: inline-block;
      padding: 2px 7px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.04em;
    }
    .badge.pass { background: rgba(34,197,94,0.15); color: #4ade80; }
    .badge.warn { background: rgba(245,158,11,0.15); color: #fbbf24; }
    .badge.fail { background: rgba(239,68,68,0.18); color: #f87171; }
    .diag-row {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      padding: 8px 0;
      border-bottom: 1px solid var(--border);
    }
    .diag-row:last-child { border-bottom: none; }
    .diag-text strong { font-size: 13px; }
    .diag-text p { margin: 2px 0 0; font-size: 12px; color: var(--muted); }
    table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
    th, td { text-align: left; padding: 7px 8px; border-bottom: 1px solid var(--border); }
    th { color: var(--muted); font-weight: 600; }
    pre {
      background: #020617;
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 10px;
      font-size: 11.5px;
      max-height: 220px;
      overflow: auto;
      color: #cbd5e1;
    }
    .muted { color: var(--muted); font-size: 12px; }
  </style>
</head>
<body>
  <header>
    <h1><span>GameCraft</span> Studio — Monte Carlo Economy &amp; LiveOps Balance Engine</h1>
    <div id="run-status" class="status">Ready</div>
  </header>

  <div class="layout">
    <aside class="panel">
      <h2>Live Parameters</h2>
      <div class="control">
        <label>Game Preset</label>
        <select id="preset-select"></select>
      </div>
      <div class="control">
        <label>Faucet Multiplier <span id="val-faucet">1.00x</span></label>
        <input id="sl-faucet" type="range" min="0.25" max="3.0" step="0.05" value="1.0" />
      </div>
      <div class="control">
        <label>Difficulty Slope <span id="val-slope">0.0042</span></label>
        <input id="sl-slope" type="range" min="0.001" max="0.025" step="0.0005" value="0.0042" />
      </div>
      <div class="control">
        <label>Energy Regen / hr <span id="val-regen">2.0/hr</span></label>
        <input id="sl-regen" type="range" min="0" max="60" step="0.5" value="2.0" />
      </div>
      <div class="control">
        <label>Gacha Pity Threshold <span id="val-pity">10 pulls</span></label>
        <input id="sl-pity" type="range" min="3" max="90" step="1" value="10" />
      </div>
      <div class="control">
        <label>F2P Cohort Share <span id="val-f2p">85%</span></label>
        <input id="sl-f2p" type="range" min="0.30" max="0.98" step="0.01" value="0.85" />
      </div>
      <div class="control">
        <label>Simulated Players <span id="val-players">2500</span></label>
        <input id="sl-players" type="range" min="500" max="10000" step="500" value="2500" />
      </div>
      <div class="control">
        <label>Simulation Horizon <span id="val-days">30d</span></label>
        <input id="sl-days" type="range" min="7" max="60" step="1" value="30" />
      </div>
      <div class="btn-row">
        <button id="btn-rerun" class="primary">Re-Simulate</button>
      </div>

      <h2 style="margin-top:20px;">One-Click Exporters</h2>
      <div class="btn-row">
        <button id="exp-unity">Unity C#</button>
        <button id="exp-godot">Godot 4</button>
        <button id="exp-ts">TypeScript</button>
        <button id="exp-gdd">GDD Markdown</button>
      </div>
      <div id="export-filename" class="muted" style="margin-top:8px;">Click an exporter to download &amp; preview.</div>
      <pre id="export-preview">// Export preview appears here</pre>
    </aside>

    <main>
      <div class="kpis">
        <div class="kpi"><div class="label">Balance Health</div><div id="kpi-health" class="val">—</div></div>
        <div class="kpi"><div class="label">Economy-only retention D1 / D7 / D30</div><div id="kpi-retention" class="val">—</div></div>
        <div class="kpi"><div class="label">Soft Supply / Sink</div><div id="kpi-inflation" class="val">—</div></div>
        <div class="kpi"><div class="label">ARPU Proxy</div><div id="kpi-arpu" class="val">—</div></div>
        <div class="kpi"><div class="label">Deadlocks</div><div id="kpi-deadlocks" class="val">—</div></div>
      </div>

      <div class="charts">
        <div class="panel">
          <h2>Currency Inflation &amp; Supply/Sink Curve</h2>
          <div id="chart-inflation"></div>
        </div>
        <div class="panel">
          <h2>Level Stuck-Rate Heatmap &amp; F2P Win Rate</h2>
          <div id="chart-levels"></div>
        </div>
        <div class="panel">
          <h2>Cohort Progression (P10 / P50 / P90)</h2>
          <div id="chart-cohorts"></div>
        </div>
        <div class="panel">
          <h2>Faucet vs Sink Breakdown</h2>
          <div id="chart-flow"></div>
        </div>
      </div>

      <div class="panel" style="margin-bottom:14px;">
        <h2>Automated Balance Health Diagnostics</h2>
        <div id="diagnostics-list"></div>
      </div>

      <div class="panel">
        <h2>Drop Table Exact Markov EV vs Monte Carlo</h2>
        <table>
          <thead>
            <tr>
              <th>Table</th><th>Pulls</th><th>Exact Base EV</th><th>Exact Pity EV</th>
              <th>Simulated EV</th><th>E[Pulls]</th><th>Fairness</th>
            </tr>
          </thead>
          <tbody id="drop-tables-body"></tbody>
        </table>
      </div>
    </main>
  </div>

  <script>
${CLIENT_JS}
  </script>
</body>
</html>`;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 2 * 1024 * 1024) {
        reject(new Error("Request body exceeds 2MB limit."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve(text ? JSON.parse(text) : {});
      } catch (err) {
        reject(new Error("Invalid JSON body: " + err.message));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

/**
 * Create the local GameCraft Studio HTTP server.
 */
export function createStudioServer() {
  const html = renderStudioHtml();

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      if (req.method === "GET" && url.pathname === "/") {
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Length": Buffer.byteLength(html),
        });
        res.end(html);
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/presets") {
        const presets = listPresets().map((meta) => ({
          ...meta,
          config: PRESETS[meta.id],
        }));
        sendJson(res, 200, { presets });
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/simulate") {
        const body = await readJsonBody(req);
        const config = body.config || PRESETS[body.preset || "puzzle-crush"];
        const sim = simulateEconomy(config, {
          players: body.players ?? 2000,
          days: body.days ?? 30,
          seed: body.seed ?? 42,
        });
        sendJson(res, 200, sim);
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/sweep") {
        const body = await readJsonBody(req);
        const config = body.config || PRESETS[body.preset || "puzzle-crush"];
        const sweep = sweepParameter(config, {
          param: body.param,
          from: Number(body.from),
          to: Number(body.to),
          steps: Number(body.steps ?? 5),
          players: Number(body.players ?? 1500),
          days: Number(body.days ?? 30),
          seed: Number(body.seed ?? 42),
        });
        sendJson(res, 200, sweep);
        return;
      }

      if (req.method === "POST" && url.pathname === "/api/export") {
        const body = await readJsonBody(req);
        const config = body.config || PRESETS[body.preset || "puzzle-crush"];
        const files = generateExportFiles(config, body.format || "gdd", body.simResult || null);
        sendJson(res, 200, { files });
        return;
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      sendJson(res, 400, { error: err.message || String(err) });
    }
  });
}

export function startStudioServer({ port = 3860, host = "127.0.0.1" } = {}) {
  return new Promise((resolve, reject) => {
    const server = createStudioServer();
    server.on("error", reject);
    server.listen(port, host, () => {
      const addr = server.address();
      resolve({
        server,
        port: addr.port,
        host,
        url: `http://${host}:${addr.port}`,
      });
    });
  });
}
