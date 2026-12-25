import {
  normalizeSchema,
  resolveLevel,
  computeDropTableEV,
  applyParamOverride,
} from "./schema.mjs";

/**
 * Fast, deterministic 32-bit seeded PRNG (Mulberry32).
 * @param {number} seed
 * @returns {() => number} Uniform float in [0, 1)
 */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Sample a single pull from a normalized drop table with optional soft/hard pity.
 * @param {object} table Normalized drop table
 * @param {number} pityState Number of consecutive pulls without guaranteedRarity (0-indexed)
 * @param {() => number} rng
 * @returns {{ entry: object, nextPityState: number, pityTriggered: boolean }}
 */
export function rollDropTable(table, pityState, rng) {
  const entries = table.entries;
  const totalWeight = entries.reduce((s, e) => s + e.weight, 0);

  if (table.pity) {
    const { threshold, guaranteedRarity, softPityStart, softPityStep } = table.pity;
    const pullNum = pityState + 1;
    const gEntries = entries.filter((e) => e.rarity === guaranteedRarity);
    const gWeight = gEntries.reduce((s, e) => s + e.weight, 0);
    const pBaseG = gWeight / totalWeight;

    let hitProb = pBaseG;
    let pityTriggered = false;
    if (pullNum >= threshold) {
      hitProb = 1.0;
      pityTriggered = true;
    } else if (pullNum >= softPityStart && softPityStep > 0) {
      hitProb = Math.min(1.0, pBaseG + (pullNum - softPityStart + 1) * softPityStep);
    }

    if (rng() < hitProb) {
      const picked = pickWeighted(gEntries, gWeight, rng);
      return { entry: picked, nextPityState: 0, pityTriggered };
    }

    const oEntries = entries.filter((e) => e.rarity !== guaranteedRarity);
    const oWeight = totalWeight - gWeight;
    const picked = oEntries.length > 0 ? pickWeighted(oEntries, oWeight, rng) : entries[0];
    return { entry: picked, nextPityState: pityState + 1, pityTriggered: false };
  }

  const picked = pickWeighted(entries, totalWeight, rng);
  return { entry: picked, nextPityState: 0, pityTriggered: false };
}

function pickWeighted(entries, totalWeight, rng) {
  let r = rng() * totalWeight;
  for (let i = 0; i < entries.length; i++) {
    r -= entries[i].weight;
    if (r <= 0) return entries[i];
  }
  return entries[entries.length - 1];
}

function quantileSorted(sorted, q) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))));
  return sorted[idx];
}

function round(v, digits = 4) {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

/**
 * Run a deterministic Monte Carlo simulation of a game economy.
 * @param {object} rawConfig
 * @param {{ players?: number, days?: number, seed?: number }} [options]
 */
export function simulateEconomy(rawConfig, options = {}) {
  const t0 = performance.now();
  const cfg = normalizeSchema(rawConfig);
  const playersCount = Math.max(10, Math.min(50000, Math.floor(options.players ?? 2000)));
  const days = Math.max(1, Math.min(365, Math.floor(options.days ?? 30)));
  const seed = Number.isFinite(options.seed) ? Math.floor(options.seed) : 42;
  const rng = mulberry32(seed);

  const currencyMap = new Map(cfg.currencies.map((c) => [c.id, c]));
  const currencyIds = cfg.currencies.map((c) => c.id);
  const softCurrency = cfg.currencies.find((c) => c.kind === "soft") || cfg.currencies[0];
  const hardCurrency = cfg.currencies.find((c) => c.kind === "hard") || null;

  // Pre-resolve levels 1..maxLevel for speed
  const levelTable = new Array(cfg.progression.maxLevel + 1);
  for (let lv = 1; lv <= cfg.progression.maxLevel; lv++) {
    levelTable[lv] = resolveLevel(cfg, lv);
  }

  // Group faucets & sinks by trigger
  const dailyFaucets = cfg.faucets.filter((f) => f.trigger === "daily");
  const levelWinFaucets = cfg.faucets.filter((f) => f.trigger === "level_win");
  const adFaucets = cfg.faucets.filter((f) => f.trigger === "ad_watch");
  const milestoneFaucets = cfg.faucets.filter((f) => f.trigger === "chapter_milestone");
  const prestigeFaucets = cfg.faucets.filter((f) => f.trigger === "prestige");

  const upgradeSinks = cfg.sinks.filter((s) => s.trigger === "upgrade");
  const reviveSink = cfg.sinks.find((s) => s.trigger === "revive") || null;
  const boosterSink = cfg.sinks.find((s) => s.trigger === "booster") || null;
  const refillSinks = cfg.sinks.filter((s) => s.trigger === "energy_refill");
  const gachaSinks = cfg.sinks.filter((s) => s.trigger === "gacha_pull");

  const dropTableMap = new Map(cfg.dropTables.map((dt) => [dt.id, dt]));
  const dropStats = new Map();
  for (const dt of cfg.dropTables) {
    dropStats.set(dt.id, {
      pulls: 0,
      totalValue: 0,
      pityTriggers: 0,
      rarityCounts: { common: 0, rare: 0, epic: 0, legendary: 0 },
    });
  }

  // Pre-check whether retry currency has any free unconditional recovery path
  const retryCid = cfg.progression.retryCost.currency;
  const retryCurrency = currencyMap.get(retryCid);
  const retryHasRegen = (retryCurrency?.regenPerHour ?? 0) > 0;
  const retryHasFreeFaucet =
    dailyFaucets.some((f) => f.currency === retryCid && f.amount > 0) ||
    adFaucets.some((f) => f.currency === retryCid && f.amount > 0);

  // Assign cohorts deterministically
  const cohortCumShares = [];
  let accShare = 0;
  for (const co of cfg.cohorts) {
    accShare += co.share;
    cohortCumShares.push(accShare);
  }

  const players = new Array(playersCount);
  for (let i = 0; i < playersCount; i++) {
    const r = rng();
    let ci = cohortCumShares.length - 1;
    for (let k = 0; k < cohortCumShares.length; k++) {
      if (r <= cohortCumShares[k]) {
        ci = k;
        break;
      }
    }
    const cohort = cfg.cohorts[ci];
    const balances = {};
    for (const c of cfg.currencies) {
      balances[c.id] = c.initial;
    }
    const pity = {};
    for (const dt of cfg.dropTables) {
      pity[dt.id] = 0;
    }
    players[i] = {
      cohortIdx: ci,
      cohort,
      isF2P: cohort.spendPropensity === 0,
      balances,
      level: 1,
      upgradeRank: 0,
      consecutiveLosses: 0,
      totalWins: 0,
      totalAttempts: 0,
      totalAds: 0,
      spendUsd: 0,
      churnedDay: null,
      deadlockedDay: null,
      pity,
    };
  }

  // Level-level telemetry
  const levelStats = new Array(cfg.progression.maxLevel + 1);
  for (let lv = 1; lv <= cfg.progression.maxLevel; lv++) {
    levelStats[lv] = {
      level: lv,
      attempts: 0,
      wins: 0,
      f2pAttempts: 0,
      f2pWins: 0,
      payerAttempts: 0,
      payerWins: 0,
      stuckPlayers: 0,
      reachedPlayers: 0,
    };
  }

  const daily = [];
  let cumulativeRevenueUsd = 0;
  const totalFaucetByCurrency = Object.fromEntries(currencyIds.map((id) => [id, 0]));
  const totalSinkByCurrency = Object.fromEntries(currencyIds.map((id) => [id, 0]));

  const addCurrency = (p, cid, amount, dayFaucet) => {
    if (amount <= 0) return 0;
    const cDef = currencyMap.get(cid);
    const prev = p.balances[cid];
    const next = cDef.cap != null ? Math.min(cDef.cap, prev + amount) : prev + amount;
    const granted = next - prev;
    p.balances[cid] = next;
    dayFaucet[cid] += granted;
    totalFaucetByCurrency[cid] += granted;
    return granted;
  };

  const spendCurrency = (p, cid, amount, daySink) => {
    if (amount <= 0) return true;
    if (p.balances[cid] < amount) return false;
    p.balances[cid] -= amount;
    daySink[cid] += amount;
    totalSinkByCurrency[cid] += amount;
    return true;
  };

  const maybeTopUpHardCurrency = (p, neededHard, dayFaucet) => {
    if (!hardCurrency || p.cohort.spendPropensity <= 0) return false;
    const remainingBudget = p.cohort.iapBudgetUsd - p.spendUsd;
    if (remainingBudget < 1.99) return false;
    if (rng() > p.cohort.spendPropensity) return false;

    const unitUsd = hardCurrency.usdValue > 0 ? hardCurrency.usdValue : 0.01;
    const packUsd = Math.min(remainingBudget, Math.max(1.99, Math.ceil(neededHard * unitUsd * 2)));
    const grantedHard = Math.round(packUsd / unitUsd);
    p.spendUsd += packUsd;
    cumulativeRevenueUsd += packUsd;
    addCurrency(p, hardCurrency.id, grantedHard, dayFaucet);
    return true;
  };

  // Track active players per cohort at key retention days
  const cohortActiveOnDay = new Map();

  for (let day = 1; day <= days; day++) {
    const dayFaucet = Object.fromEntries(currencyIds.map((id) => [id, 0]));
    const daySink = Object.fromEntries(currencyIds.map((id) => [id, 0]));
    const dayRevStart = cumulativeRevenueUsd;
    let activeCount = 0;

    for (let i = 0; i < playersCount; i++) {
      const p = players[i];
      if (p.churnedDay !== null) continue;
      activeCount++;

      const adUsesToday = {};
      const sinkUsesToday = {};

      // 1. Daily faucets
      for (const f of dailyFaucets) {
        if (p.level >= f.minLevel) {
          addCurrency(p, f.currency, f.amount, dayFaucet);
        }
      }

      // 2. Sessions
      const sessions = Math.max(1, Math.round(p.cohort.sessionsPerDay));
      const hoursPerSession = 24 / sessions;

      for (let s = 0; s < sessions; s++) {
        // Passive regen
        for (const c of cfg.currencies) {
          if (c.regenPerHour > 0) {
            const regenCap = c.regenCap ?? c.cap ?? Infinity;
            if (p.balances[c.id] < regenCap) {
              const delta = Math.min(regenCap - p.balances[c.id], c.regenPerHour * hoursPerSession);
              if (delta > 0) {
                p.balances[c.id] += delta;
                dayFaucet[c.id] += delta;
                totalFaucetByCurrency[c.id] += delta;
              }
            }
          }
        }

        // Attempts within session
        for (let a = 0; a < p.cohort.attemptsPerSession; a++) {
          const lv = Math.min(cfg.progression.maxLevel, p.level);
          const lvSpec = levelTable[lv];
          const rc = lvSpec.retryCost;

          // Ensure player can pay retry cost
          if (rc.amount > 0 && p.balances[rc.currency] < rc.amount) {
            // Try rewarded ad for retry currency
            let recovered = false;
            for (const af of adFaucets) {
              if (af.currency !== rc.currency) continue;
              const used = adUsesToday[af.id] || 0;
              if ((af.maxPerDay == null || used < af.maxPerDay) && rng() < p.cohort.adTolerance) {
                adUsesToday[af.id] = used + 1;
                p.totalAds++;
                addCurrency(p, af.currency, af.amount, dayFaucet);
                if (p.balances[rc.currency] >= rc.amount) {
                  recovered = true;
                  break;
                }
              }
            }

            // Try energy refill sink
            if (!recovered) {
              for (const rs of refillSinks) {
                if (rs.refillCurrency !== rc.currency) continue;
                const used = sinkUsesToday[rs.id] || 0;
                if (rs.maxPerDay != null && used >= rs.maxPerDay) continue;
                if (p.balances[rs.currency] < rs.baseCost && hardCurrency && rs.currency === hardCurrency.id) {
                  maybeTopUpHardCurrency(p, rs.baseCost, dayFaucet);
                }
                if (spendCurrency(p, rs.currency, rs.baseCost, daySink)) {
                  sinkUsesToday[rs.id] = used + 1;
                  addCurrency(p, rs.refillCurrency, rs.refillAmount, dayFaucet);
                  recovered = p.balances[rc.currency] >= rc.amount;
                  if (recovered) break;
                }
              }
            }

            // Deadlock check: cannot pay retryCost, no regen, no free faucet
            if (!recovered && p.balances[rc.currency] < rc.amount) {
              if (!retryHasRegen && !retryHasFreeFaucet && p.deadlockedDay === null) {
                p.deadlockedDay = day;
              }
              break;
            }
          }

          if (rc.amount > 0 && !spendCurrency(p, rc.currency, rc.amount, daySink)) {
            break;
          }

          // Optional booster before attempt
          let boosterBonus = 0;
          if (boosterSink && rng() < p.cohort.boosterUsage) {
            const used = sinkUsesToday[boosterSink.id] || 0;
            const cost = boosterSink.baseCost * (boosterSink.costScaling ** Math.min(20, Math.floor(lv / 5)));
            if ((boosterSink.maxPerDay == null || used < boosterSink.maxPerDay) && spendCurrency(p, boosterSink.currency, cost, daySink)) {
              sinkUsesToday[boosterSink.id] = used + 1;
              boosterBonus = boosterSink.winRateBonus;
            }
          }

          const upgradeBonus = Math.min(0.28, p.upgradeRank * 0.015);
          const effectiveWinProb = Math.max(
            0.02,
            Math.min(0.98, lvSpec.winRate + p.cohort.skillOffset + upgradeBonus + boosterBonus)
          );

          const st = levelStats[lv];
          st.attempts++;
          p.totalAttempts++;
          if (p.isF2P) st.f2pAttempts++;
          else st.payerAttempts++;

          let won = rng() < effectiveWinProb;

          // Revive on loss
          if (!won && reviveSink && p.consecutiveLosses + 1 >= p.cohort.reviveThreshold) {
            const revCost = reviveSink.baseCost * (reviveSink.costScaling ** Math.min(15, Math.floor(lv / 10)));
            if (p.balances[reviveSink.currency] < revCost && hardCurrency && reviveSink.currency === hardCurrency.id) {
              maybeTopUpHardCurrency(p, revCost, dayFaucet);
            }
            if (spendCurrency(p, reviveSink.currency, revCost, daySink)) {
              const reviveWinProb = Math.min(0.96, effectiveWinProb + (reviveSink.winRateBonus || 0.3));
              won = rng() < reviveWinProb;
            }
          }

          if (won) {
            st.wins++;
            if (p.isF2P) st.f2pWins++;
            else st.payerWins++;
            p.totalWins++;
            p.consecutiveLosses = 0;

            for (const [cid, amt] of Object.entries(lvSpec.winReward)) {
              addCurrency(p, cid, amt, dayFaucet);
            }
            for (const f of levelWinFaucets) {
              if (p.level >= f.minLevel) addCurrency(p, f.currency, f.amount, dayFaucet);
            }
            for (const f of milestoneFaucets) {
              if (lv % f.milestoneEvery === 0) addCurrency(p, f.currency, f.amount, dayFaucet);
            }
            if (p.level < cfg.progression.maxLevel) {
              p.level++;
            } else if (prestigeFaucets.length > 0) {
              for (const f of prestigeFaucets) {
                addCurrency(p, f.currency, f.amount, dayFaucet);
              }
              p.level = 1;
            }
          } else {
            p.consecutiveLosses++;
            // Optional rewarded ad for soft currency when low
            for (const af of adFaucets) {
              if (af.currency === rc.currency) continue;
              const used = adUsesToday[af.id] || 0;
              if ((af.maxPerDay == null || used < af.maxPerDay) && rng() < p.cohort.adTolerance * 0.5) {
                adUsesToday[af.id] = used + 1;
                p.totalAds++;
                addCurrency(p, af.currency, af.amount, dayFaucet);
              }
            }
          }
        }

        // Between-session sinks: upgrades & gacha pulls
        for (const us of upgradeSinks) {
          const used = sinkUsesToday[us.id] || 0;
          if (us.maxPerDay != null && used >= us.maxPerDay) continue;
          const cost = us.baseCost * (us.costScaling ** p.upgradeRank);
          if (p.balances[us.currency] >= cost * 1.15 && spendCurrency(p, us.currency, cost, daySink)) {
            sinkUsesToday[us.id] = used + 1;
            p.upgradeRank++;
          }
        }

        for (const gs of gachaSinks) {
          const dt = dropTableMap.get(gs.dropTableId);
          if (!dt) continue;
          const used = sinkUsesToday[gs.id] || 0;
          if (gs.maxPerDay != null && used >= gs.maxPerDay) continue;

          if (p.balances[gs.currency] < gs.baseCost && hardCurrency && gs.currency === hardCurrency.id && rng() < 0.25) {
            maybeTopUpHardCurrency(p, gs.baseCost, dayFaucet);
          }

          if (spendCurrency(p, gs.currency, gs.baseCost, daySink)) {
            sinkUsesToday[gs.id] = used + 1;
            const roll = rollDropTable(dt, p.pity[dt.id], rng);
            p.pity[dt.id] = roll.nextPityState;
            const ds = dropStats.get(dt.id);
            ds.pulls++;
            ds.totalValue += roll.entry.value;
            if (roll.pityTriggered) ds.pityTriggers++;
            ds.rarityCounts[roll.entry.rarity] = (ds.rarityCounts[roll.entry.rarity] || 0) + 1;
            if (roll.entry.reward) {
              addCurrency(p, roll.entry.reward.currency, roll.entry.reward.amount, dayFaucet);
            }
          }
        }
      }

      // 3. End-of-day churn model
      if (p.deadlockedDay !== null) {
        if (rng() < 0.65) p.churnedDay = day;
      } else if (p.consecutiveLosses >= p.cohort.churnPatience) {
        const frustration = Math.min(0.45, 0.14 + (p.consecutiveLosses - p.cohort.churnPatience) * 0.06);
        if (rng() < frustration) p.churnedDay = day;
      } else {
        // Natural decay (higher on day 1-3, lower once retained)
        const baseChurn = day <= 3 ? 0.045 : day <= 7 ? 0.022 : 0.012;
        if (rng() < baseChurn) p.churnedDay = day;
      }
    }

    // Record cohort retention snapshots on key days
    if (day === 1 || day === 7 || day === 14 || day === 30 || day === days) {
      const counts = new Array(cfg.cohorts.length).fill(0);
      for (const p of players) {
        if (p.churnedDay === null || p.churnedDay > day) counts[p.cohortIdx]++;
      }
      cohortActiveOnDay.set(day, counts);
    }

    // Daily means & inflation index
    const meanBalance = {};
    const supplySinkRatio = {};
    for (const cid of currencyIds) {
      let sum = 0;
      let denom = 0;
      for (const p of players) {
        if (p.churnedDay === null || p.churnedDay >= day) {
          sum += p.balances[cid];
          denom++;
        }
      }
      meanBalance[cid] = denom > 0 ? round(sum / denom, 2) : 0;
      supplySinkRatio[cid] =
        daySink[cid] > 0 ? round(dayFaucet[cid] / daySink[cid], 3) : dayFaucet[cid] > 0 ? 5.0 : 1.0;
    }

    const dayRevenue = cumulativeRevenueUsd - dayRevStart;
    daily.push({
      day,
      activePlayers: activeCount,
      retentionRate: round(activeCount / playersCount, 4),
      faucetVolume: Object.fromEntries(currencyIds.map((id) => [id, round(dayFaucet[id], 1)])),
      sinkVolume: Object.fromEntries(currencyIds.map((id) => [id, round(daySink[id], 1)])),
      supplySinkRatio,
      meanBalance,
      inflationIndex: supplySinkRatio[softCurrency.id],
      dailyRevenueUsd: round(dayRevenue, 2),
      cumulativeLtvUsd: round(cumulativeRevenueUsd / playersCount, 4),
      dailyArpdauUsd: activeCount > 0 ? round(dayRevenue / activeCount, 4) : 0,
    });
  }

  // Count stuck players per level (players who ended or churned at that level)
  for (const p of players) {
    const lv = Math.min(cfg.progression.maxLevel, p.level);
    for (let k = 1; k <= lv; k++) {
      levelStats[k].reachedPlayers++;
    }
    if (p.level < cfg.progression.maxLevel && (p.churnedDay !== null || p.consecutiveLosses >= 3)) {
      levelStats[lv].stuckPlayers++;
    }
  }

  const levels = [];
  for (let lv = 1; lv <= cfg.progression.maxLevel; lv++) {
    const st = levelStats[lv];
    if (st.attempts === 0) continue;
    const winRate = st.wins / st.attempts;
    const f2pWinRate = st.f2pAttempts > 0 ? st.f2pWins / st.f2pAttempts : winRate;
    const payerWinRate = st.payerAttempts > 0 ? st.payerWins / st.payerAttempts : winRate;
    const stuckRate = st.reachedPlayers > 0 ? st.stuckPlayers / st.reachedPlayers : 0;
    const meanRetries = st.wins > 0 ? st.attempts / st.wins : st.attempts;

    const isBottleneck = stuckRate >= 0.18 || winRate < 0.25;
    const isPaywallCliff =
      st.f2pAttempts >= 25 &&
      ((f2pWinRate < 0.22 && payerWinRate - f2pWinRate >= 0.12) || stuckRate >= 0.30);

    levels.push({
      level: lv,
      attempts: st.attempts,
      wins: st.wins,
      winRate: round(winRate, 4),
      f2pWinRate: round(f2pWinRate, 4),
      payerWinRate: round(payerWinRate, 4),
      reachedPlayers: st.reachedPlayers,
      stuckPlayers: st.stuckPlayers,
      stuckRate: round(stuckRate, 4),
      meanRetries: round(meanRetries, 2),
      isBottleneck,
      isPaywallCliff,
    });
  }

  // Cohort summaries
  const cohorts = cfg.cohorts.map((co, ci) => {
    const group = players.filter((p) => p.cohortIdx === ci);
    const n = group.length;
    const sortedLevels = group.map((p) => p.level).sort((a, b) => a - b);
    const sumLevel = sortedLevels.reduce((s, v) => s + v, 0);
    const totalRev = group.reduce((s, p) => s + p.spendUsd, 0);
    const deadlocked = group.filter((p) => p.deadlockedDay !== null).length;
    const totalAds = group.reduce((s, p) => s + p.totalAds, 0);

    const retAt = (d) => {
      const snap = cohortActiveOnDay.get(Math.min(d, days));
      return snap && n > 0 ? round(snap[ci] / n, 4) : 0;
    };

    return {
      id: co.id,
      name: co.name,
      players: n,
      retentionD1: retAt(1),
      retentionD7: retAt(7),
      retentionD30: retAt(30),
      levelP10: quantileSorted(sortedLevels, 0.1),
      levelP50: quantileSorted(sortedLevels, 0.5),
      levelP90: quantileSorted(sortedLevels, 0.9),
      meanLevel: n > 0 ? round(sumLevel / n, 2) : 0,
      arpuUsd: n > 0 ? round(totalRev / n, 3) : 0,
      totalRevenueUsd: round(totalRev, 2),
      deadlockedCount: deadlocked,
      adsPerPlayer: n > 0 ? round(totalAds / n, 2) : 0,
    };
  });

  // Drop table exact vs empirical EV
  const dropTables = cfg.dropTables.map((dt) => {
    const exact = computeDropTableEV(dt);
    const ds = dropStats.get(dt.id);
    const empiricalEV = ds.pulls > 0 ? ds.totalValue / ds.pulls : null;
    return {
      id: dt.id,
      name: dt.name,
      pulls: ds.pulls,
      exactBaseEV: round(exact.baseEV, 3),
      exactPityEV: round(exact.pityAdjustedEV, 3),
      empiricalEV: empiricalEV != null ? round(empiricalEV, 3) : null,
      expectedPullsToGuaranteed: exact.expectedPullsToGuaranteed ? round(exact.expectedPullsToGuaranteed, 2) : null,
      pityTriggerRate: ds.pulls > 0 ? round(ds.pityTriggers / ds.pulls, 4) : 0,
      evToCostRatio: round(exact.evToCostRatio, 3),
      fairnessScore: exact.fairnessScore,
      rarityCounts: ds.rarityCounts,
    };
  });

  // Overall summary & automated diagnostics
  const deadlockedTotal = players.filter((p) => p.deadlockedDay !== null).length;
  const deadlockRate = deadlockedTotal / playersCount;
  const avgInflation =
    daily.reduce((s, d) => s + d.inflationIndex, 0) / Math.max(1, daily.length);
  const softTotalRatio =
    totalSinkByCurrency[softCurrency.id] > 0
      ? totalFaucetByCurrency[softCurrency.id] / totalSinkByCurrency[softCurrency.id]
      : totalFaucetByCurrency[softCurrency.id] > 0
        ? 5.0
        : 1.0;

  const paywallCliffs = levels.filter((l) => l.isPaywallCliff);
  const bottlenecks = levels.filter((l) => l.isBottleneck);

  const diagnostics = [];
  let healthScore = 100;

  // 1. Deadlock check
  if (deadlockedTotal > 0) {
    healthScore -= 45;
    diagnostics.push({
      code: "DEADLOCK",
      status: "FAIL",
      title: "Economy Deadlock Detected",
      detail: `${deadlockedTotal} players (${round(deadlockRate * 100, 2)}%) ran out of "${retryCid}" with zero passive regen and no unconditional free faucet.`,
    });
  } else {
    diagnostics.push({
      code: "DEADLOCK",
      status: "PASS",
      title: "No Economy Deadlocks",
      detail: `All ${playersCount} simulated players maintained recoverable access to "${retryCid}".`,
    });
  }

  // 2. Inflation / Deflation check
  if (softTotalRatio > 2.4) {
    healthScore -= 25;
    diagnostics.push({
      code: "INFLATION",
      status: "FAIL",
      title: `Severe ${softCurrency.name} Inflation`,
      detail: `Supply/sink ratio is ${round(softTotalRatio, 2)}x (${Math.round(totalFaucetByCurrency[softCurrency.id]).toLocaleString()} in vs ${Math.round(totalSinkByCurrency[softCurrency.id]).toLocaleString()} out). Add stronger sinks or trim faucets.`,
    });
  } else if (softTotalRatio > 1.65) {
    healthScore -= 12;
    diagnostics.push({
      code: "INFLATION",
      status: "WARN",
      title: `Moderate ${softCurrency.name} Inflation`,
      detail: `Supply/sink ratio is ${round(softTotalRatio, 2)}x. Soft currency will accumulate faster than sinks absorb it.`,
    });
  } else if (softTotalRatio < 0.65) {
    healthScore -= 12;
    diagnostics.push({
      code: "INFLATION",
      status: "WARN",
      title: `${softCurrency.name} Starvation (Deflation)`,
      detail: `Supply/sink ratio is ${round(softTotalRatio, 2)}x. Players drain soft currency faster than they earn it.`,
    });
  } else {
    diagnostics.push({
      code: "INFLATION",
      status: "PASS",
      title: `Healthy ${softCurrency.name} Flow`,
      detail: `Supply/sink ratio is ${round(softTotalRatio, 2)}x (target band 0.65x–1.65x).`,
    });
  }

  // 3. Paywall cliff check
  if (paywallCliffs.length >= 3) {
    healthScore -= 20;
    diagnostics.push({
      code: "PAYWALL_CLIFF",
      status: "FAIL",
      title: "Severe Paywall Cliffs Detected",
      detail: `${paywallCliffs.length} levels (${paywallCliffs.slice(0, 6).map((l) => "L" + l.level).join(", ")}) show steep F2P collapse or >=30% stuck rate.`,
    });
  } else if (paywallCliffs.length > 0) {
    healthScore -= 10;
    diagnostics.push({
      code: "PAYWALL_CLIFF",
      status: "WARN",
      title: "Paywall / Difficulty Spike Warning",
      detail: `Level(s) ${paywallCliffs.map((l) => "L" + l.level).join(", ")} flagged for high F2P friction or stuck rate.`,
    });
  } else {
    diagnostics.push({
      code: "PAYWALL_CLIFF",
      status: "PASS",
      title: "Smooth Difficulty Progression",
      detail: `No severe F2P paywall cliffs detected across ${levels.length} reached levels (${bottlenecks.length} mild bottleneck(s)).`,
    });
  }

  // 4. Drop table fairness
  const worstTable = dropTables.reduce((w, dt) => (!w || dt.fairnessScore < w.fairnessScore ? dt : w), null);
  if (worstTable) {
    if (worstTable.fairnessScore < 60) {
      healthScore -= 15;
      diagnostics.push({
        code: "DROP_FAIRNESS",
        status: "FAIL",
        title: `Unfair Drop Table: ${worstTable.name}`,
        detail: `EV/cost ratio is ${worstTable.evToCostRatio}x (fairness ${worstTable.fairnessScore}/100).`,
      });
    } else if (worstTable.fairnessScore < 80) {
      healthScore -= 6;
      diagnostics.push({
        code: "DROP_FAIRNESS",
        status: "WARN",
        title: `Tight Drop Table EV: ${worstTable.name}`,
        detail: `EV/cost ratio is ${worstTable.evToCostRatio}x (fairness ${worstTable.fairnessScore}/100).`,
      });
    } else {
      diagnostics.push({
        code: "DROP_FAIRNESS",
        status: "PASS",
        title: "Fair Drop Tables & Pity Math",
        detail: `All ${dropTables.length} drop table(s) pass EV fairness (min score ${worstTable.fairnessScore}/100).`,
      });
    }
  }

  healthScore = Math.max(0, Math.min(100, Math.round(healthScore)));
  const hasFail = diagnostics.some((d) => d.status === "FAIL");
  const hasWarn = diagnostics.some((d) => d.status === "WARN");
  const overallStatus = hasFail ? "FAIL" : hasWarn ? "WARN" : "PASS";

  const d1 = daily[0]?.retentionRate ?? 0;
  const d7 = daily[Math.min(6, daily.length - 1)]?.retentionRate ?? 0;
  const d30 = daily[daily.length - 1]?.retentionRate ?? 0;

  return {
    meta: {
      configId: cfg.meta.id,
      configName: cfg.meta.name,
      genre: cfg.meta.genre,
      players: playersCount,
      days,
      seed,
      durationMs: round(performance.now() - t0, 2),
      softCurrencyId: softCurrency.id,
      softCurrencyName: softCurrency.name,
    },
    summary: {
      overallStatus,
      healthScore,
      d1Retention: d1,
      d7Retention: d7,
      d30Retention: d30,
      softSupplySinkRatio: round(softTotalRatio, 3),
      avgDailyInflationIndex: round(avgInflation, 3),
      deadlockedPlayers: deadlockedTotal,
      deadlockRate: round(deadlockRate, 4),
      paywallCliffLevels: paywallCliffs.map((l) => l.level),
      bottleneckLevels: bottlenecks.map((l) => l.level),
      totalRevenueUsd: round(cumulativeRevenueUsd, 2),
      arpuUsd: round(cumulativeRevenueUsd / playersCount, 4),
      totalFaucetByCurrency: Object.fromEntries(currencyIds.map((id) => [id, round(totalFaucetByCurrency[id], 1)])),
      totalSinkByCurrency: Object.fromEntries(currencyIds.map((id) => [id, round(totalSinkByCurrency[id], 1)])),
    },
    diagnostics,
    daily,
    levels,
    cohorts,
    dropTables,
  };
}

/**
 * Sensitivity sweep over a single parameter path.
 * @param {object} rawConfig
 * @param {{ param: string, from: number, to: number, steps?: number, players?: number, days?: number, seed?: number }} opts
 */
export function sweepParameter(rawConfig, opts) {
  const { param, from, to } = opts;
  const steps = Math.max(2, Math.min(50, Math.floor(opts.steps ?? 5)));
  const players = opts.players ?? 1500;
  const days = opts.days ?? 30;
  const seed = opts.seed ?? 42;

  const points = [];
  for (let i = 0; i < steps; i++) {
    const t = steps === 1 ? 0 : i / (steps - 1);
    const value = round(from + (to - from) * t, 6);
    const mutated = applyParamOverride(rawConfig, param, value);
    const sim = simulateEconomy(mutated, { players, days, seed });
    points.push({
      value,
      healthScore: sim.summary.healthScore,
      overallStatus: sim.summary.overallStatus,
      softSupplySinkRatio: sim.summary.softSupplySinkRatio,
      d7Retention: sim.summary.d7Retention,
      d30Retention: sim.summary.d30Retention,
      deadlockRate: sim.summary.deadlockRate,
      paywallCliffCount: sim.summary.paywallCliffLevels.length,
      arpuUsd: sim.summary.arpuUsd,
    });
  }

  // Optimal point: highest healthScore, preferring zero deadlocks and supply/sink ratio closest to 1.15
  const ranked = [...points].sort((a, b) => {
    if ((a.deadlockRate > 0) !== (b.deadlockRate > 0)) return a.deadlockRate > 0 ? 1 : -1;
    if (b.healthScore !== a.healthScore) return b.healthScore - a.healthScore;
    return Math.abs(a.softSupplySinkRatio - 1.15) - Math.abs(b.softSupplySinkRatio - 1.15);
  });

  return {
    param,
    from,
    to,
    steps,
    players,
    days,
    seed,
    points,
    optimal: ranked[0],
  };
}
