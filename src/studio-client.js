/* gamecraft-studio local web UI client (zero external dependencies) */
(function () {
  const state = {
    presets: {},
    activePresetId: "puzzle-crush",
    baseConfig: null,
    lastSim: null,
    sliders: {
      faucetMult: 1.0,
      difficultySlope: 0.0042,
      energyRegen: 2.0,
      pityThreshold: 10,
      f2pShare: 0.85,
      players: 2500,
      days: 30,
      seed: 42,
    },
  };

  const $ = (id) => document.getElementById(id);

  function fmtNum(n) {
    if (n == null || Number.isNaN(n)) return "-";
    if (Math.abs(n) >= 1e6) return (n / 1e6).toFixed(2) + "M";
    if (Math.abs(n) >= 1e3) return (n / 1e3).toFixed(1) + "k";
    return String(Math.round(n * 100) / 100);
  }

  function pct(n) {
    return (n * 100).toFixed(1) + "%";
  }

  function escHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function buildMutatedConfig() {
    const cfg = JSON.parse(JSON.stringify(state.baseConfig));
    const fm = state.sliders.faucetMult;
    for (const f of cfg.faucets) {
      f.amount = Math.round(f.amount * fm * 100) / 100;
    }
    cfg.progression.difficultySlope = state.sliders.difficultySlope;

    const energyCur = cfg.currencies.find((c) => c.kind === "energy");
    if (energyCur) {
      energyCur.regenPerHour = state.sliders.energyRegen;
    }
    if (cfg.dropTables && cfg.dropTables[0] && cfg.dropTables[0].pity) {
      cfg.dropTables[0].pity.threshold = Math.max(2, Math.round(state.sliders.pityThreshold));
    }

    // Adjust F2P vs Payer cohort shares proportionally
    const f2pTarget = state.sliders.f2pShare;
    const payerTarget = Math.max(0.01, 1 - f2pTarget);
    const f2pList = cfg.cohorts.filter((c) => c.spendPropensity === 0);
    const payerList = cfg.cohorts.filter((c) => c.spendPropensity > 0);
    const f2pSum = f2pList.reduce((s, c) => s + c.share, 0) || 1;
    const payerSum = payerList.reduce((s, c) => s + c.share, 0) || 1;
    for (const c of f2pList) c.share = (c.share / f2pSum) * f2pTarget;
    for (const c of payerList) c.share = (c.share / payerSum) * payerTarget;

    return cfg;
  }

  function syncSlidersFromConfig(cfg) {
    const energyCur = cfg.currencies.find((c) => c.kind === "energy");
    const pity = cfg.dropTables && cfg.dropTables[0] && cfg.dropTables[0].pity;
    const f2pSum = cfg.cohorts
      .filter((c) => c.spendPropensity === 0)
      .reduce((s, c) => s + c.share, 0);

    state.sliders.faucetMult = 1.0;
    state.sliders.difficultySlope = cfg.progression.difficultySlope;
    state.sliders.energyRegen = energyCur ? energyCur.regenPerHour : 0;
    state.sliders.pityThreshold = pity ? pity.threshold : 10;
    state.sliders.f2pShare = Math.round(f2pSum * 100) / 100;

    $("sl-faucet").value = String(state.sliders.faucetMult);
    $("sl-slope").value = String(state.sliders.difficultySlope);
    $("sl-regen").max = String(Math.max(40, Math.ceil((state.sliders.energyRegen || 5) * 3)));
    $("sl-regen").value = String(state.sliders.energyRegen);
    $("sl-pity").value = String(state.sliders.pityThreshold);
    $("sl-f2p").value = String(state.sliders.f2pShare);
    updateSliderLabels();
  }

  function updateSliderLabels() {
    $("val-faucet").textContent = state.sliders.faucetMult.toFixed(2) + "x";
    $("val-slope").textContent = state.sliders.difficultySlope.toFixed(4);
    $("val-regen").textContent = state.sliders.energyRegen.toFixed(1) + "/hr";
    $("val-pity").textContent = String(Math.round(state.sliders.pityThreshold)) + " pulls";
    $("val-f2p").textContent = Math.round(state.sliders.f2pShare * 100) + "%";
    $("val-players").textContent = String(state.sliders.players);
    $("val-days").textContent = String(state.sliders.days) + "d";
  }

  async function runSimulation() {
    if (!state.baseConfig) return;
    const cfg = buildMutatedConfig();
    $("run-status").textContent = "Simulating...";
    try {
      const res = await fetch("/api/simulate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          config: cfg,
          players: state.sliders.players,
          days: state.sliders.days,
          seed: state.sliders.seed,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Simulation failed");
      state.lastSim = data;
      renderAll(data);
      $("run-status").textContent =
        "Simulated " + data.meta.players.toLocaleString() + " players in " + data.meta.durationMs + "ms";
    } catch (err) {
      $("run-status").textContent = "Error: " + err.message;
    }
  }

  function renderAll(sim) {
    renderKpis(sim);
    renderDiagnostics(sim);
    renderInflationChart(sim);
    renderLevelHeatmap(sim);
    renderCohortChart(sim);
    renderFaucetSinkChart(sim);
    renderDropTables(sim);
  }

  function renderKpis(sim) {
    const s = sim.summary;
    const badgeClass = s.overallStatus === "PASS" ? "pass" : s.overallStatus === "WARN" ? "warn" : "fail";
    $("kpi-health").innerHTML =
      '<span class="badge ' + badgeClass + '">' + s.overallStatus + "</span> " + s.healthScore + "/100";
    $("kpi-retention").textContent = pct(s.d1Retention) + " / " + pct(s.d7Retention) + " / " + pct(s.d30Retention);
    $("kpi-inflation").textContent = s.softSupplySinkRatio.toFixed(2) + "x";
    $("kpi-arpu").textContent = "$" + s.arpuUsd.toFixed(2);
    $("kpi-deadlocks").textContent = s.deadlockedPlayers + " (" + pct(s.deadlockRate) + ")";
  }

  function renderDiagnostics(sim) {
    const html = sim.diagnostics
      .map(function (d) {
        const cls = d.status === "PASS" ? "pass" : d.status === "WARN" ? "warn" : "fail";
        return (
          '<div class="diag-row">' +
          '<span class="badge ' + cls + '">' + escHtml(d.status) + "</span>" +
          '<div class="diag-text"><strong>' + escHtml(d.title) + "</strong><p>" + escHtml(d.detail) + "</p></div>" +
          "</div>"
        );
      })
      .join("");
    $("diagnostics-list").innerHTML = html;
  }

  function renderInflationChart(sim) {
    const daily = sim.daily;
    const softId = sim.meta.softCurrencyId;
    const W = 520;
    const H = 190;
    const pad = { l: 46, r: 42, t: 16, b: 28 };
    const iw = W - pad.l - pad.r;
    const ih = H - pad.t - pad.b;

    const balances = daily.map((d) => d.meanBalance[softId] || 0);
    const ratios = daily.map((d) => Math.min(3.5, d.inflationIndex || 1));
    const maxBal = Math.max(10, ...balances);
    const maxRat = Math.max(2.0, ...ratios);

    const x = (i) => pad.l + (daily.length <= 1 ? 0 : (i / (daily.length - 1)) * iw);
    const yBal = (v) => pad.t + ih - (v / maxBal) * ih;
    const yRat = (v) => pad.t + ih - (v / maxRat) * ih;

    const balPts = balances.map((v, i) => x(i).toFixed(1) + "," + yBal(v).toFixed(1)).join(" ");
    const ratPts = ratios.map((v, i) => x(i).toFixed(1) + "," + yRat(v).toFixed(1)).join(" ");
    const areaPts =
      pad.l + "," + (pad.t + ih) + " " + balPts + " " + (pad.l + iw) + "," + (pad.t + ih);

    const ref1Y = yRat(1.0).toFixed(1);

    const svg =
      '<svg viewBox="0 0 ' + W + " " + H + '" class="chart-svg">' +
      '<line x1="' + pad.l + '" y1="' + ref1Y + '" x2="' + (W - pad.r) + '" y2="' + ref1Y + '" stroke="#475569" stroke-dasharray="4 4" stroke-width="1"/>' +
      '<polygon points="' + areaPts + '" fill="rgba(56,189,248,0.14)"/>' +
      '<polyline points="' + balPts + '" fill="none" stroke="#38bdf8" stroke-width="2.2"/>' +
      '<polyline points="' + ratPts + '" fill="none" stroke="#f59e0b" stroke-width="2" stroke-dasharray="5 3"/>' +
      '<text x="' + pad.l + '" y="12" fill="#38bdf8" font-size="10">Mean ' + escHtml(sim.meta.softCurrencyName) + " (max " + fmtNum(maxBal) + ")</text>" +
      '<text x="' + (W - pad.r - 135) + '" y="12" fill="#f59e0b" font-size="10">Supply/Sink Ratio (1.0 dashed)</text>' +
      '<text x="' + pad.l + '" y="' + (H - 6) + '" fill="#94a3b8" font-size="10">Day 1</text>' +
      '<text x="' + (W - pad.r - 36) + '" y="' + (H - 6) + '" fill="#94a3b8" font-size="10">Day ' + daily.length + "</text>" +
      "</svg>";
    $("chart-inflation").innerHTML = svg;
  }

  function renderLevelHeatmap(sim) {
    const levels = sim.levels.slice(0, 60);
    const W = 520;
    const H = 190;
    const pad = { l: 38, r: 16, t: 18, b: 28 };
    const iw = W - pad.l - pad.r;
    const ih = H - pad.t - pad.b;

    if (levels.length === 0) {
      $("chart-levels").innerHTML = '<div class="muted">No level attempts recorded.</div>';
      return;
    }

    const barW = Math.max(3, iw / levels.length - 1.5);
    const maxStuck = Math.max(0.35, ...levels.map((l) => l.stuckRate));

    const bars = levels
      .map(function (l, i) {
        const bx = pad.l + (i / levels.length) * iw;
        const bh = Math.max(2, (l.stuckRate / maxStuck) * ih);
        const by = pad.t + ih - bh;
        const fill = l.isPaywallCliff ? "#ef4444" : l.isBottleneck ? "#f59e0b" : "#22c55e";
        return (
          '<rect x="' + bx.toFixed(1) + '" y="' + by.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + bh.toFixed(1) + '" rx="1.5" fill="' + fill + '">' +
          "<title>L" + l.level + ": Stuck " + pct(l.stuckRate) + " | F2P Win " + pct(l.f2pWinRate) + "</title></rect>"
        );
      })
      .join("");

    const winPts = levels
      .map(function (l, i) {
        const wx = pad.l + (i / levels.length) * iw + barW / 2;
        const wy = pad.t + ih - l.f2pWinRate * ih;
        return wx.toFixed(1) + "," + wy.toFixed(1);
      })
      .join(" ");

    const svg =
      '<svg viewBox="0 0 ' + W + " " + H + '" class="chart-svg">' +
      bars +
      '<polyline points="' + winPts + '" fill="none" stroke="#e2e8f0" stroke-width="1.6"/>' +
      '<text x="' + pad.l + '" y="12" fill="#e2e8f0" font-size="10">White line: F2P Win Rate | Bars: Stuck Rate (Red = Paywall Cliff)</text>' +
      '<text x="' + pad.l + '" y="' + (H - 6) + '" fill="#94a3b8" font-size="10">L' + levels[0].level + "</text>" +
      '<text x="' + (W - 44) + '" y="' + (H - 6) + '" fill="#94a3b8" font-size="10">L' + levels[levels.length - 1].level + "</text>" +
      "</svg>";
    $("chart-levels").innerHTML = svg;
  }

  function renderCohortChart(sim) {
    const cohorts = sim.cohorts;
    const W = 520;
    const H = 190;
    const pad = { l: 112, r: 24, t: 16, b: 22 };
    const iw = W - pad.l - pad.r;
    const ih = H - pad.t - pad.b;
    const maxLv = Math.max(10, ...cohorts.map((c) => c.levelP90));
    const rowH = ih / Math.max(1, cohorts.length);

    const rows = cohorts
      .map(function (c, i) {
        const cy = pad.t + i * rowH + rowH * 0.5;
        const x10 = pad.l + (c.levelP10 / maxLv) * iw;
        const x50 = pad.l + (c.levelP50 / maxLv) * iw;
        const x90 = pad.l + (c.levelP90 / maxLv) * iw;
        return (
          '<text x="8" y="' + (cy + 4).toFixed(1) + '" fill="#cbd5e1" font-size="11">' + escHtml(c.name) + "</text>" +
          '<line x1="' + x10.toFixed(1) + '" y1="' + cy.toFixed(1) + '" x2="' + x90.toFixed(1) + '" y2="' + cy.toFixed(1) + '" stroke="#38bdf8" stroke-width="5" stroke-linecap="round" opacity="0.45"/>' +
          '<circle cx="' + x50.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="4.5" fill="#38bdf8"/>' +
          '<text x="' + (x90 + 6).toFixed(1) + '" y="' + (cy + 4).toFixed(1) + '" fill="#94a3b8" font-size="10">L' + c.levelP50 + " (D7 " + pct(c.retentionD7) + ")</text>"
        );
      })
      .join("");

    const svg =
      '<svg viewBox="0 0 ' + W + " " + H + '" class="chart-svg">' +
      '<text x="' + pad.l + '" y="11" fill="#94a3b8" font-size="10">Level Progression P10 – P50 (dot) – P90</text>' +
      rows +
      "</svg>";
    $("chart-cohorts").innerHTML = svg;
  }

  function renderFaucetSinkChart(sim) {
    const fMap = sim.summary.totalFaucetByCurrency;
    const sMap = sim.summary.totalSinkByCurrency;
    const cids = Object.keys(fMap);
    const W = 520;
    const H = 190;
    const pad = { l: 82, r: 24, t: 18, b: 18 };
    const iw = W - pad.l - pad.r;
    const ih = H - pad.t - pad.b;
    const rowH = ih / Math.max(1, cids.length);

    const rows = cids
      .map(function (cid, i) {
        const fv = fMap[cid] || 0;
        const sv = sMap[cid] || 0;
        const maxV = Math.max(1, fv, sv);
        const fw = (fv / maxV) * (iw * 0.78);
        const sw = (sv / maxV) * (iw * 0.78);
        const ry = pad.t + i * rowH;
        return (
          '<text x="8" y="' + (ry + rowH * 0.55).toFixed(1) + '" fill="#cbd5e1" font-size="11">' + escHtml(cid) + "</text>" +
          '<rect x="' + pad.l + '" y="' + (ry + 4).toFixed(1) + '" width="' + fw.toFixed(1) + '" height="10" rx="2" fill="#22c55e"/>' +
          '<text x="' + (pad.l + fw + 5).toFixed(1) + '" y="' + (ry + 13).toFixed(1) + '" fill="#86efac" font-size="9.5">+' + fmtNum(fv) + "</text>" +
          '<rect x="' + pad.l + '" y="' + (ry + 17).toFixed(1) + '" width="' + sw.toFixed(1) + '" height="10" rx="2" fill="#f43f5e"/>' +
          '<text x="' + (pad.l + sw + 5).toFixed(1) + '" y="' + (ry + 26).toFixed(1) + '" fill="#fda4af" font-size="9.5">-' + fmtNum(sv) + "</text>"
        );
      })
      .join("");

    const svg =
      '<svg viewBox="0 0 ' + W + " " + H + '" class="chart-svg">' +
      '<text x="' + pad.l + '" y="12" fill="#94a3b8" font-size="10">Green: Total Faucet Volume | Red: Total Sink Volume (normalized per currency)</text>' +
      rows +
      "</svg>";
    $("chart-flow").innerHTML = svg;
  }

  function renderDropTables(sim) {
    if (!sim.dropTables || sim.dropTables.length === 0) {
      $("drop-tables-body").innerHTML = '<tr><td colspan="7" class="muted">No drop tables in this preset.</td></tr>';
      return;
    }
    $("drop-tables-body").innerHTML = sim.dropTables
      .map(function (dt) {
        return (
          "<tr>" +
          "<td><strong>" + escHtml(dt.name) + "</strong></td>" +
          "<td>" + dt.pulls.toLocaleString() + "</td>" +
          "<td>" + dt.exactBaseEV + "</td>" +
          "<td>" + dt.exactPityEV + "</td>" +
          "<td>" + (dt.empiricalEV != null ? dt.empiricalEV : "—") + "</td>" +
          "<td>" + (dt.expectedPullsToGuaranteed != null ? dt.expectedPullsToGuaranteed : "—") + "</td>" +
          "<td>" + dt.fairnessScore + "/100</td>" +
          "</tr>"
        );
      })
      .join("");
  }

  async function doExport(format) {
    const cfg = buildMutatedConfig();
    const res = await fetch("/api/export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ config: cfg, format: format, simResult: state.lastSim }),
    });
    const data = await res.json();
    if (!res.ok) {
      $("export-preview").textContent = "Export error: " + (data.error || "unknown");
      return;
    }
    const primary = data.files[0];
    $("export-filename").textContent = data.files.map((f) => f.name).join(" + ");
    $("export-preview").textContent = primary.content;

    // Trigger download for primary file
    const blob = new Blob([primary.content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = primary.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 500);
  }

  let debounceTimer = null;
  function scheduleRun() {
    updateSliderLabels();
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(runSimulation, 120);
  }

  async function init() {
    const res = await fetch("/api/presets");
    const data = await res.json();
    const sel = $("preset-select");
    sel.innerHTML = "";
    for (const p of data.presets) {
      state.presets[p.id] = p.config;
      const opt = document.createElement("option");
      opt.value = p.id;
      opt.textContent = p.name + " (" + p.genre + ")";
      sel.appendChild(opt);
    }

    sel.addEventListener("change", function () {
      state.activePresetId = sel.value;
      state.baseConfig = state.presets[sel.value];
      syncSlidersFromConfig(state.baseConfig);
      runSimulation();
    });

    $("sl-faucet").addEventListener("input", function (e) {
      state.sliders.faucetMult = parseFloat(e.target.value);
      scheduleRun();
    });
    $("sl-slope").addEventListener("input", function (e) {
      state.sliders.difficultySlope = parseFloat(e.target.value);
      scheduleRun();
    });
    $("sl-regen").addEventListener("input", function (e) {
      state.sliders.energyRegen = parseFloat(e.target.value);
      scheduleRun();
    });
    $("sl-pity").addEventListener("input", function (e) {
      state.sliders.pityThreshold = parseInt(e.target.value, 10);
      scheduleRun();
    });
    $("sl-f2p").addEventListener("input", function (e) {
      state.sliders.f2pShare = parseFloat(e.target.value);
      scheduleRun();
    });
    $("sl-players").addEventListener("input", function (e) {
      state.sliders.players = parseInt(e.target.value, 10);
      scheduleRun();
    });
    $("sl-days").addEventListener("input", function (e) {
      state.sliders.days = parseInt(e.target.value, 10);
      scheduleRun();
    });

    $("btn-rerun").addEventListener("click", runSimulation);
    for (const fmt of ["unity", "godot", "ts", "gdd"]) {
      $("exp-" + fmt).addEventListener("click", function () {
        doExport(fmt);
      });
    }

    state.baseConfig = state.presets[state.activePresetId];
    sel.value = state.activePresetId;
    syncSlidersFromConfig(state.baseConfig);
    await runSimulation();
  }

  window.addEventListener("DOMContentLoaded", init);
})();
