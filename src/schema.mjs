/**
 * Declarative game economy schema validation, normalization,
 * level curve resolution, and exact Markov-chain drop-table EV math.
 */

const VALID_CURRENCY_KINDS = new Set(["soft", "hard", "energy", "item"]);
const VALID_CURVES = new Set(["linear", "logistic", "sawtooth", "exponential"]);
const VALID_FAUCET_TRIGGERS = new Set([
  "daily",
  "level_win",
  "ad_watch",
  "chapter_milestone",
  "prestige",
]);
const VALID_SINK_TRIGGERS = new Set([
  "upgrade",
  "revive",
  "booster",
  "gacha_pull",
  "energy_refill",
]);
const VALID_RARITIES = new Set(["common", "rare", "epic", "legendary"]);

/**
 * Validate a raw game economy configuration.
 * @param {object} config
 * @returns {{ valid: boolean, errors: string[], warnings: string[] }}
 */
export function validateSchema(config) {
  const errors = [];
  const warnings = [];

  if (!config || typeof config !== "object") {
    return { valid: false, errors: ["Config must be a non-null object."], warnings };
  }

  if (!config.meta || typeof config.meta.name !== "string" || !config.meta.name.trim()) {
    errors.push("meta.name is required and must be a non-empty string.");
  }

  // Currencies
  const currencyIds = new Set();
  if (!Array.isArray(config.currencies) || config.currencies.length === 0) {
    errors.push("currencies must be a non-empty array.");
  } else {
    for (const [i, c] of config.currencies.entries()) {
      if (!c || typeof c.id !== "string" || !c.id.trim()) {
        errors.push(`currencies[${i}].id must be a non-empty string.`);
        continue;
      }
      if (currencyIds.has(c.id)) {
        errors.push(`Duplicate currency id "${c.id}".`);
      }
      currencyIds.add(c.id);
      if (!VALID_CURRENCY_KINDS.has(c.kind)) {
        errors.push(`currencies[${i}].kind ("${c.kind}") must be one of soft, hard, energy, item.`);
      }
      if (typeof c.initial !== "number" || c.initial < 0) {
        errors.push(`currencies[${i}].initial must be a non-negative number.`);
      }
      if (c.cap != null && (typeof c.cap !== "number" || c.cap <= 0)) {
        errors.push(`currencies[${i}].cap must be a positive number or null.`);
      }
      if (c.regenPerHour != null && (typeof c.regenPerHour !== "number" || c.regenPerHour < 0)) {
        errors.push(`currencies[${i}].regenPerHour must be a non-negative number.`);
      }
    }
  }

  // Progression
  const prog = config.progression;
  if (!prog || typeof prog !== "object") {
    errors.push("progression object is required.");
  } else {
    if (!Number.isInteger(prog.maxLevel) || prog.maxLevel < 1) {
      errors.push("progression.maxLevel must be an integer >= 1.");
    }
    if (typeof prog.baseWinRate !== "number" || prog.baseWinRate <= 0 || prog.baseWinRate > 1) {
      errors.push("progression.baseWinRate must be in (0, 1].");
    }
    if (typeof prog.difficultySlope !== "number" || prog.difficultySlope < 0) {
      errors.push("progression.difficultySlope must be a non-negative number.");
    }
    if (prog.difficultyCurve && !VALID_CURVES.has(prog.difficultyCurve)) {
      errors.push(`progression.difficultyCurve ("${prog.difficultyCurve}") is invalid.`);
    }
    if (prog.retryCost) {
      if (!currencyIds.has(prog.retryCost.currency)) {
        errors.push(`progression.retryCost.currency ("${prog.retryCost.currency}") not found in currencies.`);
      }
      if (typeof prog.retryCost.amount !== "number" || prog.retryCost.amount < 0) {
        errors.push("progression.retryCost.amount must be >= 0.");
      }
    }
    if (prog.winReward && typeof prog.winReward === "object") {
      for (const [cid, amt] of Object.entries(prog.winReward)) {
        if (!currencyIds.has(cid)) {
          errors.push(`progression.winReward references unknown currency "${cid}".`);
        }
        if (typeof amt !== "number" || amt < 0) {
          errors.push(`progression.winReward["${cid}"] must be >= 0.`);
        }
      }
    }
  }

  // Faucets
  if (!Array.isArray(config.faucets)) {
    errors.push("faucets must be an array.");
  } else {
    for (const [i, f] of config.faucets.entries()) {
      if (!f || typeof f.id !== "string") errors.push(`faucets[${i}].id is required.`);
      if (!VALID_FAUCET_TRIGGERS.has(f?.trigger)) {
        errors.push(`faucets[${i}].trigger ("${f?.trigger}") is invalid.`);
      }
      if (!currencyIds.has(f?.currency)) {
        errors.push(`faucets[${i}].currency ("${f?.currency}") not found in currencies.`);
      }
      if (typeof f?.amount !== "number" || f.amount < 0) {
        errors.push(`faucets[${i}].amount must be >= 0.`);
      }
    }
  }

  // Sinks
  if (!Array.isArray(config.sinks)) {
    errors.push("sinks must be an array.");
  } else {
    for (const [i, s] of config.sinks.entries()) {
      if (!s || typeof s.id !== "string") errors.push(`sinks[${i}].id is required.`);
      if (!VALID_SINK_TRIGGERS.has(s?.trigger)) {
        errors.push(`sinks[${i}].trigger ("${s?.trigger}") is invalid.`);
      }
      if (!currencyIds.has(s?.currency)) {
        errors.push(`sinks[${i}].currency ("${s?.currency}") not found in currencies.`);
      }
      if (typeof s?.baseCost !== "number" || s.baseCost < 0) {
        errors.push(`sinks[${i}].baseCost must be >= 0.`);
      }
    }
  }

  // Drop tables
  if (config.dropTables != null) {
    if (!Array.isArray(config.dropTables)) {
      errors.push("dropTables must be an array if provided.");
    } else {
      for (const [i, dt] of config.dropTables.entries()) {
        if (!dt || typeof dt.id !== "string") {
          errors.push(`dropTables[${i}].id is required.`);
          continue;
        }
        if (!Array.isArray(dt.entries) || dt.entries.length === 0) {
          errors.push(`dropTables[${i}].entries must be a non-empty array.`);
          continue;
        }
        let weightSum = 0;
        for (const [j, e] of dt.entries.entries()) {
          if (!VALID_RARITIES.has(e.rarity)) {
            errors.push(`dropTables[${i}].entries[${j}].rarity ("${e.rarity}") is invalid.`);
          }
          if (typeof e.weight !== "number" || e.weight <= 0) {
            errors.push(`dropTables[${i}].entries[${j}].weight must be > 0.`);
          } else {
            weightSum += e.weight;
          }
        }
        if (weightSum <= 0) {
          errors.push(`dropTables[${i}] total entry weight must be > 0.`);
        }
        if (dt.pity) {
          if (!Number.isInteger(dt.pity.threshold) || dt.pity.threshold < 1) {
            errors.push(`dropTables[${i}].pity.threshold must be an integer >= 1.`);
          }
          const hasGuaranteed = dt.entries.some((e) => e.rarity === dt.pity.guaranteedRarity);
          if (!hasGuaranteed) {
            errors.push(
              `dropTables[${i}].pity.guaranteedRarity ("${dt.pity.guaranteedRarity}") has no matching entry.`
            );
          }
        }
      }
    }
  }

  // Cohorts
  if (!Array.isArray(config.cohorts) || config.cohorts.length === 0) {
    errors.push("cohorts must be a non-empty array.");
  } else {
    let shareSum = 0;
    for (const [i, co] of config.cohorts.entries()) {
      if (!co || typeof co.id !== "string") errors.push(`cohorts[${i}].id is required.`);
      if (typeof co?.share !== "number" || co.share < 0) {
        errors.push(`cohorts[${i}].share must be >= 0.`);
      } else {
        shareSum += co.share;
      }
      if (typeof co?.sessionsPerDay !== "number" || co.sessionsPerDay <= 0) {
        errors.push(`cohorts[${i}].sessionsPerDay must be > 0.`);
      }
    }
    if (shareSum <= 0) {
      errors.push("Sum of cohort shares must be > 0.");
    } else if (Math.abs(shareSum - 1) > 0.02) {
      warnings.push(`Cohort shares sum to ${shareSum.toFixed(3)}; they will be normalized to 1.0.`);
    }
  }

  return { valid: errors.length === 0, errors, warnings };
}

/**
 * Deep-clone and normalize a validated config with sensible defaults.
 * @param {object} raw
 */
export function normalizeSchema(raw) {
  const check = validateSchema(raw);
  if (!check.valid) {
    throw new Error(`Invalid game economy schema:\n - ${check.errors.join("\n - ")}`);
  }

  const cfg = structuredClone(raw);
  cfg.meta = {
    id: cfg.meta.id || cfg.meta.name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    name: cfg.meta.name,
    genre: cfg.meta.genre || "casual",
    version: cfg.meta.version || "1.0.0",
    author: cfg.meta.author || "Indie Studio",
    description: cfg.meta.description || "",
  };

  cfg.currencies = cfg.currencies.map((c) => ({
    id: c.id,
    name: c.name || c.id,
    kind: c.kind,
    initial: c.initial,
    cap: c.cap ?? null,
    regenPerHour: c.regenPerHour ?? 0,
    regenCap: c.regenCap ?? c.cap ?? null,
    usdValue: c.usdValue ?? (c.kind === "hard" ? 0.01 : 0),
  }));

  cfg.progression = {
    maxLevel: cfg.progression.maxLevel,
    baseWinRate: cfg.progression.baseWinRate,
    difficultySlope: cfg.progression.difficultySlope,
    difficultyCurve: cfg.progression.difficultyCurve || "linear",
    sawtoothPeriod: cfg.progression.sawtoothPeriod ?? 10,
    sawtoothBoost: cfg.progression.sawtoothBoost ?? 0.14,
    retryCost: cfg.progression.retryCost || { currency: cfg.currencies[0].id, amount: 0 },
    winReward: cfg.progression.winReward || {},
    rewardScaling: cfg.progression.rewardScaling ?? 0.02,
    levelOverrides: cfg.progression.levelOverrides || {},
  };

  cfg.faucets = (cfg.faucets || []).map((f) => ({
    id: f.id,
    name: f.name || f.id,
    trigger: f.trigger,
    currency: f.currency,
    amount: f.amount,
    maxPerDay: f.maxPerDay ?? null,
    milestoneEvery: f.milestoneEvery ?? 10,
    minLevel: f.minLevel ?? 1,
  }));

  cfg.sinks = (cfg.sinks || []).map((s) => ({
    id: s.id,
    name: s.name || s.id,
    trigger: s.trigger,
    currency: s.currency,
    baseCost: s.baseCost,
    costScaling: s.costScaling ?? 1.0,
    maxPerDay: s.maxPerDay ?? null,
    winRateBonus: s.winRateBonus ?? 0,
    refillAmount: s.refillAmount ?? 0,
    refillCurrency: s.refillCurrency ?? null,
    dropTableId: s.dropTableId ?? null,
  }));

  cfg.dropTables = (cfg.dropTables || []).map((dt) => ({
    id: dt.id,
    name: dt.name || dt.id,
    pullCost: dt.pullCost || null,
    pity: dt.pity
      ? {
          threshold: dt.pity.threshold,
          guaranteedRarity: dt.pity.guaranteedRarity,
          softPityStart: dt.pity.softPityStart ?? dt.pity.threshold,
          softPityStep: dt.pity.softPityStep ?? 0,
        }
      : null,
    entries: dt.entries.map((e) => ({
      id: e.id,
      name: e.name || e.id,
      rarity: e.rarity,
      weight: e.weight,
      value: e.value ?? 1,
      reward: e.reward || null,
    })),
  }));

  const shareSum = cfg.cohorts.reduce((acc, c) => acc + c.share, 0);
  cfg.cohorts = cfg.cohorts.map((c) => ({
    id: c.id,
    name: c.name || c.id,
    share: c.share / shareSum,
    sessionsPerDay: c.sessionsPerDay,
    attemptsPerSession: c.attemptsPerSession ?? 5,
    skillOffset: c.skillOffset ?? 0,
    adTolerance: c.adTolerance ?? 0.3,
    spendPropensity: c.spendPropensity ?? 0,
    iapBudgetUsd: c.iapBudgetUsd ?? 0,
    reviveThreshold: c.reviveThreshold ?? 2,
    boosterUsage: c.boosterUsage ?? 0.15,
    churnPatience: c.churnPatience ?? 8,
  }));

  return cfg;
}

/**
 * Resolve win probability, retry cost, and rewards for a given 1-indexed level.
 * @param {object} cfg Normalized config
 * @param {number} level 1-indexed level number
 */
export function resolveLevel(cfg, level) {
  const p = cfg.progression;
  const override = p.levelOverrides[String(level)] || p.levelOverrides[level] || null;

  let winRate = p.baseWinRate;
  const norm = Math.max(0, level - 1);

  if (p.difficultyCurve === "linear") {
    winRate = p.baseWinRate - p.difficultySlope * norm;
  } else if (p.difficultyCurve === "logistic") {
    const mid = p.maxLevel * 0.45;
    const k = Math.max(0.01, p.difficultySlope * 6);
    const drop = 1 / (1 + Math.exp(-k * (norm - mid)));
    winRate = p.baseWinRate - (p.baseWinRate - 0.12) * drop;
  } else if (p.difficultyCurve === "exponential") {
    winRate = p.baseWinRate * Math.exp(-p.difficultySlope * norm);
  } else if (p.difficultyCurve === "sawtooth") {
    const period = Math.max(2, p.sawtoothPeriod);
    const posInCycle = (level - 1) % period;
    const cycleIndex = Math.floor((level - 1) / period);
    const baseTrend = p.baseWinRate - p.difficultySlope * norm;
    const rampDown = (posInCycle / (period - 1)) * p.sawtoothBoost;
    const isBoss = level % period === 0;
    const bossPenalty = isBoss ? p.sawtoothBoost * 0.9 + cycleIndex * 0.005 : 0;
    winRate = baseTrend - rampDown - bossPenalty;
  }

  if (override && typeof override.winRate === "number") {
    winRate = override.winRate;
  }

  winRate = Math.max(0.04, Math.min(0.96, winRate));

  const retryCost = override?.retryCost
    ? { ...p.retryCost, ...override.retryCost }
    : { ...p.retryCost };

  const scale = 1 + p.rewardScaling * norm;
  const winReward = {};
  for (const [cid, amt] of Object.entries(override?.winReward || p.winReward)) {
    winReward[cid] = Math.round(amt * scale * 100) / 100;
  }

  return { level, winRate, retryCost, winReward };
}

/**
 * Exact probability distribution & expected value for a drop table,
 * including exact discrete Markov-chain solution for soft + hard pity timers.
 * @param {object} table Normalized drop table
 */
export function computeDropTableEV(table) {
  const totalWeight = table.entries.reduce((s, e) => s + e.weight, 0);
  const baseProbabilities = {};
  const rarityProb = {};

  let baseEV = 0;
  for (const e of table.entries) {
    const p = e.weight / totalWeight;
    baseProbabilities[e.id] = p;
    rarityProb[e.rarity] = (rarityProb[e.rarity] || 0) + p;
    baseEV += p * e.value;
  }

  if (!table.pity) {
    const costPerPull = table.pullCost?.amount ?? 0;
    const evToCostRatio = costPerPull > 0 ? baseEV / costPerPull : 1;
    return {
      id: table.id,
      name: table.name,
      baseProbabilities,
      pityAdjustedProbabilities: { ...baseProbabilities },
      baseEV,
      pityAdjustedEV: baseEV,
      expectedPullsToGuaranteed: null,
      guaranteedRarity: null,
      costPerPull,
      evToCostRatio,
      fairnessScore: computeFairnessScore(evToCostRatio, null),
    };
  }

  const { threshold, guaranteedRarity, softPityStart, softPityStep } = table.pity;
  const guaranteedEntries = table.entries.filter((e) => e.rarity === guaranteedRarity);
  const otherEntries = table.entries.filter((e) => e.rarity !== guaranteedRarity);
  const gWeightSum = guaranteedEntries.reduce((s, e) => s + e.weight, 0);
  const oWeightSum = otherEntries.reduce((s, e) => s + e.weight, 0);

  const pBaseG = gWeightSum / totalWeight;

  // Probability of hitting guaranteedRarity on the (s+1)-th pull since last hit (state s in 0..threshold-1)
  const hitProbAtState = new Array(threshold);
  for (let s = 0; s < threshold; s++) {
    const pullNum = s + 1;
    if (pullNum >= threshold) {
      hitProbAtState[s] = 1.0;
    } else if (pullNum >= softPityStart && softPityStep > 0) {
      hitProbAtState[s] = Math.min(1.0, pBaseG + (pullNum - softPityStart + 1) * softPityStep);
    } else {
      hitProbAtState[s] = pBaseG;
    }
  }

  // Exact stationary distribution pi[s] of the pity counter Markov chain:
  // pi[s] = pi[0] * prod_{k=0}^{s-1} (1 - hitProbAtState[k])
  // Sum_{s=0}^{threshold-1} pi[s] = 1 => pi[0] = 1 / E[pulls to guaranteed]
  const survival = new Array(threshold);
  survival[0] = 1.0;
  let expectedPullsToGuaranteed = 1.0;
  for (let s = 1; s < threshold; s++) {
    survival[s] = survival[s - 1] * (1 - hitProbAtState[s - 1]);
    expectedPullsToGuaranteed += survival[s];
  }

  const pGuaranteedExact = 1 / expectedPullsToGuaranteed;
  const pOtherExact = 1 - pGuaranteedExact;

  const pityAdjustedProbabilities = {};
  let pityAdjustedEV = 0;
  for (const e of table.entries) {
    let prob;
    if (e.rarity === guaranteedRarity) {
      prob = pGuaranteedExact * (e.weight / gWeightSum);
    } else {
      prob = oWeightSum > 0 ? pOtherExact * (e.weight / oWeightSum) : 0;
    }
    pityAdjustedProbabilities[e.id] = prob;
    pityAdjustedEV += prob * e.value;
  }

  const costPerPull = table.pullCost?.amount ?? 0;
  const evToCostRatio = costPerPull > 0 ? pityAdjustedEV / costPerPull : 1;

  return {
    id: table.id,
    name: table.name,
    baseProbabilities,
    pityAdjustedProbabilities,
    baseEV,
    pityAdjustedEV,
    expectedPullsToGuaranteed,
    guaranteedRarity,
    costPerPull,
    evToCostRatio,
    fairnessScore: computeFairnessScore(evToCostRatio, expectedPullsToGuaranteed),
  };
}

function computeFairnessScore(evToCostRatio, expectedPulls) {
  let score = 100;
  if (evToCostRatio < 0.5) score -= 45;
  else if (evToCostRatio < 0.8) score -= 20;
  else if (evToCostRatio > 2.5) score -= 15;
  if (expectedPulls != null && expectedPulls > 90) score -= 25;
  else if (expectedPulls != null && expectedPulls > 65) score -= 10;
  return Math.max(0, Math.min(100, Math.round(score)));
}

/**
 * Apply a dot-path parameter override to a cloned config.
 * Supports array index OR matching item id, e.g.:
 *   "progression.difficultySlope"
 *   "sinks.revive.baseCost"
 *   "currencies.energy.regenPerHour"
 *   "dropTables.0.pity.threshold"
 *   "faucets.*.amount" (multiplier if path ends with "*multiplier" or direct set)
 * @param {object} config
 * @param {string} paramPath
 * @param {number} value
 */
export function applyParamOverride(config, paramPath, value) {
  const clone = structuredClone(config);
  const parts = paramPath.split(".");

  // Special virtual parameter: faucetMultiplier scales all faucet amounts
  if (paramPath === "faucetMultiplier") {
    for (const f of clone.faucets) {
      f.amount = Math.round(f.amount * value * 100) / 100;
    }
    return clone;
  }
  if (paramPath === "sinkMultiplier") {
    for (const s of clone.sinks) {
      s.baseCost = Math.round(s.baseCost * value * 100) / 100;
    }
    return clone;
  }

  let cur = clone;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i];
    if (Array.isArray(cur)) {
      const idx = Number(key);
      if (Number.isInteger(idx) && idx >= 0 && idx < cur.length) {
        cur = cur[idx];
      } else {
        const found = cur.find((item) => item && (item.id === key || item.trigger === key));
        if (!found) {
          throw new Error(`Parameter path "${paramPath}": could not find "${key}" in array.`);
        }
        cur = found;
      }
    } else if (cur && typeof cur === "object" && key in cur) {
      cur = cur[key];
    } else {
      throw new Error(`Parameter path "${paramPath}": segment "${key}" not found.`);
    }
  }

  const last = parts[parts.length - 1];
  if (!cur || typeof cur !== "object") {
    throw new Error(`Parameter path "${paramPath}": target parent is not an object.`);
  }
  cur[last] = value;
  return clone;
}
