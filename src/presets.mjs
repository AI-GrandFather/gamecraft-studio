import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

/**
 * Three realistic, immediately runnable indie & mobile game economy presets:
 * 1. puzzle-crush (Block / Match-3 puzzle, 100 levels)
 * 2. merge-story  (Merge-2 narrative game, 50 chapters)
 * 3. idle-dungeon (Idle / incremental RPG, 120 stages, prestige + gacha pity)
 */
export const PRESETS = {
  "puzzle-crush": {
    meta: {
      id: "puzzle-crush",
      name: "Puzzle Crush",
      genre: "Match-3 / Block Puzzle",
      version: "1.2.0",
      author: "Athar Builds",
      description:
        "100-level sawtooth Match-3 / Block puzzle economy with regenerating lives, streak milestones, boosters, +5 move revives, and a lucky spin chest.",
    },
    currencies: [
      { id: "coins", name: "Coins", kind: "soft", initial: 600, cap: 500000, regenPerHour: 0 },
      { id: "gems", name: "Gems", kind: "hard", initial: 40, cap: 50000, regenPerHour: 0, usdValue: 0.01 },
      { id: "lives", name: "Lives", kind: "energy", initial: 5, cap: 10, regenPerHour: 2.0, regenCap: 5 },
      { id: "stars", name: "Stars", kind: "item", initial: 0, cap: 10000, regenPerHour: 0 },
    ],
    progression: {
      maxLevel: 100,
      baseWinRate: 0.78,
      difficultySlope: 0.0042,
      difficultyCurve: "sawtooth",
      sawtoothPeriod: 10,
      sawtoothBoost: 0.16,
      retryCost: { currency: "lives", amount: 1 },
      winReward: { coins: 90, stars: 1 },
      rewardScaling: 0.015,
      levelOverrides: {
        "20": { winRate: 0.34 },
        "50": { winRate: 0.28 },
        "80": { winRate: 0.24 },
      },
    },
    faucets: [
      { id: "daily_login", name: "Daily Login Bonus", trigger: "daily", currency: "coins", amount: 150 },
      { id: "daily_gems", name: "Daily Quest Gems", trigger: "daily", currency: "gems", amount: 5 },
      { id: "ad_life", name: "Rewarded Ad (+1 Life)", trigger: "ad_watch", currency: "lives", amount: 1, maxPerDay: 4 },
      { id: "ad_coins", name: "Rewarded Ad (+120 Coins)", trigger: "ad_watch", currency: "coins", amount: 120, maxPerDay: 3 },
      { id: "chapter_chest", name: "10-Level Milestone Chest", trigger: "chapter_milestone", currency: "coins", amount: 450, milestoneEvery: 10 },
      { id: "chapter_gems", name: "10-Level Milestone Gems", trigger: "chapter_milestone", currency: "gems", amount: 25, milestoneEvery: 10 },
    ],
    sinks: [
      { id: "revive", name: "+5 Moves Revive", trigger: "revive", currency: "coins", baseCost: 350, costScaling: 1.05, winRateBonus: 0.35 },
      { id: "booster", name: "Pre-Level Rocket Booster", trigger: "booster", currency: "coins", baseCost: 220, costScaling: 1.02, winRateBonus: 0.18, maxPerDay: 4 },
      { id: "life_refill", name: "Refill Lives", trigger: "energy_refill", currency: "gems", baseCost: 20, refillCurrency: "lives", refillAmount: 5, maxPerDay: 3 },
      { id: "lucky_chest", name: "Lucky Spin Chest", trigger: "gacha_pull", currency: "gems", baseCost: 30, dropTableId: "lucky_wheel", maxPerDay: 2 },
    ],
    dropTables: [
      {
        id: "lucky_wheel",
        name: "Lucky Booster Wheel",
        pullCost: { currency: "gems", amount: 30 },
        pity: { threshold: 10, guaranteedRarity: "legendary", softPityStart: 7, softPityStep: 0.12 },
        entries: [
          { id: "coin_pouch", name: "200 Coins", rarity: "common", weight: 58, value: 18, reward: { currency: "coins", amount: 200 } },
          { id: "rocket_pack", name: "2x Rocket Boosters", rarity: "rare", weight: 28, value: 32, reward: { currency: "coins", amount: 440 } },
          { id: "mega_bundle", name: "Mega Clear Bundle", rarity: "epic", weight: 11, value: 65, reward: { currency: "coins", amount: 900 } },
          { id: "jackpot_gems", name: "Jackpot 150 Gems", rarity: "legendary", weight: 3, value: 150, reward: { currency: "gems", amount: 150 } },
        ],
      },
    ],
    cohorts: [
      { id: "f2p_casual", name: "F2P Casual", share: 0.55, sessionsPerDay: 2, attemptsPerSession: 4, skillOffset: -0.03, adTolerance: 0.45, spendPropensity: 0, iapBudgetUsd: 0, reviveThreshold: 3, boosterUsage: 0.12, churnPatience: 8 },
      { id: "f2p_grinder", name: "F2P Grinder", share: 0.30, sessionsPerDay: 4, attemptsPerSession: 5, skillOffset: 0.05, adTolerance: 0.75, spendPropensity: 0, iapBudgetUsd: 0, reviveThreshold: 2, boosterUsage: 0.22, churnPatience: 12 },
      { id: "minnow", name: "Minnow ($5)", share: 0.10, sessionsPerDay: 3, attemptsPerSession: 5, skillOffset: 0.02, adTolerance: 0.30, spendPropensity: 0.25, iapBudgetUsd: 6, reviveThreshold: 2, boosterUsage: 0.30, churnPatience: 14 },
      { id: "dolphin", name: "Dolphin ($25)", share: 0.04, sessionsPerDay: 4, attemptsPerSession: 6, skillOffset: 0.04, adTolerance: 0.10, spendPropensity: 0.55, iapBudgetUsd: 28, reviveThreshold: 1, boosterUsage: 0.45, churnPatience: 18 },
      { id: "whale", name: "Whale ($120)", share: 0.01, sessionsPerDay: 5, attemptsPerSession: 7, skillOffset: 0.06, adTolerance: 0.0, spendPropensity: 0.85, iapBudgetUsd: 140, reviveThreshold: 1, boosterUsage: 0.65, churnPatience: 24 },
    ],
  },

  "merge-story": {
    meta: {
      id: "merge-story",
      name: "Merge Story",
      genre: "Merge-2 Narrative",
      version: "1.0.0",
      author: "Athar Builds",
      description:
        "50-chapter Merge-2 mystery game with energy regeneration, generator upgrades, order fulfillment rewards, and mystery supply crates.",
    },
    currencies: [
      { id: "coins", name: "Coins", kind: "soft", initial: 400, cap: 300000, regenPerHour: 0 },
      { id: "gems", name: "Gems", kind: "hard", initial: 60, cap: 40000, regenPerHour: 0, usdValue: 0.01 },
      { id: "energy", name: "Energy", kind: "energy", initial: 100, cap: 200, regenPerHour: 30, regenCap: 100 },
      { id: "story_keys", name: "Story Keys", kind: "item", initial: 0, cap: 500, regenPerHour: 0 },
    ],
    progression: {
      maxLevel: 50,
      baseWinRate: 0.82,
      difficultySlope: 0.0085,
      difficultyCurve: "logistic",
      retryCost: { currency: "energy", amount: 22 },
      winReward: { coins: 140, story_keys: 1 },
      rewardScaling: 0.03,
      levelOverrides: {
        "15": { retryCost: { currency: "energy", amount: 28 } },
        "35": { retryCost: { currency: "energy", amount: 34 } },
      },
    },
    faucets: [
      { id: "daily_energy_gift", name: "Daily Energy Box", trigger: "daily", currency: "energy", amount: 50 },
      { id: "daily_coins", name: "Daily Cafe Orders", trigger: "daily", currency: "coins", amount: 200 },
      { id: "daily_gems", name: "Daily Merge Tasks", trigger: "daily", currency: "gems", amount: 8 },
      { id: "ad_energy", name: "Watch Ad (+25 Energy)", trigger: "ad_watch", currency: "energy", amount: 25, maxPerDay: 4 },
      { id: "chapter_reward", name: "Chapter Completion Box", trigger: "chapter_milestone", currency: "gems", amount: 35, milestoneEvery: 5 },
    ],
    sinks: [
      { id: "gen_upgrade", name: "Upgrade Generator", trigger: "upgrade", currency: "coins", baseCost: 260, costScaling: 1.14, winRateBonus: 0.018, maxPerDay: 3 },
      { id: "energy_refill", name: "Buy 100 Energy", trigger: "energy_refill", currency: "gems", baseCost: 15, refillCurrency: "energy", refillAmount: 100, maxPerDay: 4 },
      { id: "bubble_pop", name: "Pop Merge Bubble", trigger: "booster", currency: "coins", baseCost: 180, costScaling: 1.04, winRateBonus: 0.14, maxPerDay: 3 },
      { id: "mystery_crate", name: "Mystery Supply Crate", trigger: "gacha_pull", currency: "gems", baseCost: 40, dropTableId: "supply_crate", maxPerDay: 2 },
    ],
    dropTables: [
      {
        id: "supply_crate",
        name: "Mystery Supply Crate",
        pullCost: { currency: "gems", amount: 40 },
        pity: { threshold: 15, guaranteedRarity: "legendary", softPityStart: 10, softPityStep: 0.09 },
        entries: [
          { id: "energy_orb", name: "Energy Orb (+40)", rarity: "common", weight: 55, value: 24, reward: { currency: "energy", amount: 40 } },
          { id: "coin_stack", name: "Coin Stack (500)", rarity: "rare", weight: 29, value: 42, reward: { currency: "coins", amount: 500 } },
          { id: "gen_part", name: "Generator Core", rarity: "epic", weight: 12, value: 85, reward: { currency: "coins", amount: 1100 } },
          { id: "golden_scissor", name: "Golden Scissors", rarity: "legendary", weight: 4, value: 190, reward: { currency: "gems", amount: 180 } },
        ],
      },
    ],
    cohorts: [
      { id: "f2p_casual", name: "F2P Casual", share: 0.50, sessionsPerDay: 2, attemptsPerSession: 4, skillOffset: -0.02, adTolerance: 0.55, spendPropensity: 0, iapBudgetUsd: 0, reviveThreshold: 3, boosterUsage: 0.15, churnPatience: 9 },
      { id: "f2p_grinder", name: "F2P Grinder", share: 0.33, sessionsPerDay: 4, attemptsPerSession: 5, skillOffset: 0.04, adTolerance: 0.80, spendPropensity: 0, iapBudgetUsd: 0, reviveThreshold: 2, boosterUsage: 0.25, churnPatience: 14 },
      { id: "minnow", name: "Minnow ($8)", share: 0.11, sessionsPerDay: 3, attemptsPerSession: 5, skillOffset: 0.02, adTolerance: 0.35, spendPropensity: 0.30, iapBudgetUsd: 9, reviveThreshold: 2, boosterUsage: 0.35, churnPatience: 15 },
      { id: "dolphin", name: "Dolphin ($35)", share: 0.045, sessionsPerDay: 4, attemptsPerSession: 6, skillOffset: 0.04, adTolerance: 0.10, spendPropensity: 0.60, iapBudgetUsd: 38, reviveThreshold: 1, boosterUsage: 0.45, churnPatience: 20 },
      { id: "whale", name: "Whale ($160)", share: 0.015, sessionsPerDay: 5, attemptsPerSession: 7, skillOffset: 0.05, adTolerance: 0.0, spendPropensity: 0.88, iapBudgetUsd: 165, reviveThreshold: 1, boosterUsage: 0.60, churnPatience: 25 },
    ],
  },

  "idle-dungeon": {
    meta: {
      id: "idle-dungeon",
      name: "Idle Dungeon",
      genre: "Idle / Incremental RPG",
      version: "1.0.0",
      author: "Athar Builds",
      description:
        "120-stage incremental dungeon crawler with exponential hero upgrade scaling, stamina raids, prestige shard resets, and a 60-pull mythic gear banner with soft pity.",
    },
    currencies: [
      { id: "gold", name: "Gold", kind: "soft", initial: 500, cap: 50000000, regenPerHour: 0 },
      { id: "gems", name: "Mythic Gems", kind: "hard", initial: 120, cap: 200000, regenPerHour: 0, usdValue: 0.01 },
      { id: "stamina", name: "Raid Stamina", kind: "energy", initial: 40, cap: 80, regenPerHour: 12, regenCap: 40 },
      { id: "shards", name: "Prestige Shards", kind: "item", initial: 0, cap: 100000, regenPerHour: 0 },
    ],
    progression: {
      maxLevel: 120,
      baseWinRate: 0.84,
      difficultySlope: 0.011,
      difficultyCurve: "exponential",
      retryCost: { currency: "stamina", amount: 6 },
      winReward: { gold: 180, shards: 2 },
      rewardScaling: 0.045,
      levelOverrides: {
        "30": { winRate: 0.35 },
        "60": { winRate: 0.25 },
        "90": { winRate: 0.18 },
      },
    },
    faucets: [
      { id: "offline_idle", name: "Offline Idle Gold", trigger: "daily", currency: "gold", amount: 420 },
      { id: "daily_gems", name: "Daily Dungeon Gems", trigger: "daily", currency: "gems", amount: 25 },
      { id: "ad_stamina", name: "Tavern Ad (+15 Stamina)", trigger: "ad_watch", currency: "stamina", amount: 15, maxPerDay: 3 },
      { id: "boss_milestone", name: "Boss Floor Chest", trigger: "chapter_milestone", currency: "gems", amount: 60, milestoneEvery: 15 },
      { id: "prestige_bonus", name: "Prestige Reset Bonus", trigger: "prestige", currency: "shards", amount: 25, minLevel: 20 },
    ],
    sinks: [
      { id: "hero_upgrade", name: "Hero Gear Upgrade", trigger: "upgrade", currency: "gold", baseCost: 240, costScaling: 1.16, winRateBonus: 0.022, maxPerDay: 5 },
      { id: "raid_potion", name: "Battle Elixir", trigger: "booster", currency: "gold", baseCost: 300, costScaling: 1.06, winRateBonus: 0.15, maxPerDay: 3 },
      { id: "stamina_refill", name: "Refill Stamina", trigger: "energy_refill", currency: "gems", baseCost: 25, refillCurrency: "stamina", refillAmount: 40, maxPerDay: 3 },
      { id: "mythic_banner", name: "Mythic Gear Summon", trigger: "gacha_pull", currency: "gems", baseCost: 50, dropTableId: "mythic_banner", maxPerDay: 4 },
    ],
    dropTables: [
      {
        id: "mythic_banner",
        name: "Mythic Gear Banner",
        pullCost: { currency: "gems", amount: 50 },
        pity: { threshold: 60, guaranteedRarity: "legendary", softPityStart: 40, softPityStep: 0.045 },
        entries: [
          { id: "iron_blade", name: "Iron Blade", rarity: "common", weight: 70, value: 22, reward: { currency: "gold", amount: 300 } },
          { id: "steel_plate", name: "Steel Plate", rarity: "rare", weight: 21, value: 55, reward: { currency: "gold", amount: 750 } },
          { id: "arcane_staff", name: "Arcane Staff", rarity: "epic", weight: 7.5, value: 140, reward: { currency: "gold", amount: 2000 } },
          { id: "mythic_relic", name: "Mythic Relic", rarity: "legendary", weight: 1.5, value: 650, reward: { currency: "gems", amount: 250 } },
        ],
      },
    ],
    cohorts: [
      { id: "f2p_casual", name: "F2P Casual", share: 0.45, sessionsPerDay: 2, attemptsPerSession: 5, skillOffset: -0.02, adTolerance: 0.50, spendPropensity: 0, iapBudgetUsd: 0, reviveThreshold: 3, boosterUsage: 0.15, churnPatience: 10 },
      { id: "f2p_grinder", name: "F2P Grinder", share: 0.35, sessionsPerDay: 4, attemptsPerSession: 6, skillOffset: 0.04, adTolerance: 0.80, spendPropensity: 0, iapBudgetUsd: 0, reviveThreshold: 2, boosterUsage: 0.25, churnPatience: 15 },
      { id: "minnow", name: "Minnow ($10)", share: 0.12, sessionsPerDay: 3, attemptsPerSession: 6, skillOffset: 0.03, adTolerance: 0.30, spendPropensity: 0.32, iapBudgetUsd: 12, reviveThreshold: 2, boosterUsage: 0.35, churnPatience: 16 },
      { id: "dolphin", name: "Dolphin ($45)", share: 0.06, sessionsPerDay: 4, attemptsPerSession: 7, skillOffset: 0.05, adTolerance: 0.10, spendPropensity: 0.62, iapBudgetUsd: 50, reviveThreshold: 1, boosterUsage: 0.50, churnPatience: 22 },
      { id: "whale", name: "Whale ($220)", share: 0.02, sessionsPerDay: 5, attemptsPerSession: 8, skillOffset: 0.07, adTolerance: 0.0, spendPropensity: 0.90, iapBudgetUsd: 240, reviveThreshold: 1, boosterUsage: 0.70, churnPatience: 28 },
    ],
  },
};

export function listPresets() {
  return Object.entries(PRESETS).map(([id, cfg]) => ({
    id,
    name: cfg.meta.name,
    genre: cfg.meta.genre,
    maxLevel: cfg.progression.maxLevel,
    description: cfg.meta.description,
  }));
}

export function getPreset(name) {
  const preset = PRESETS[name];
  if (!preset) {
    throw new Error(`Unknown preset "${name}". Available presets: ${Object.keys(PRESETS).join(", ")}`);
  }
  return structuredClone(preset);
}

/**
 * Load either a built-in preset name or a local JSON file path.
 * @param {string} presetOrPath
 */
export async function loadConfig(presetOrPath) {
  if (PRESETS[presetOrPath]) {
    return getPreset(presetOrPath);
  }
  const abs = resolve(presetOrPath);
  const text = await readFile(abs, "utf8");
  return JSON.parse(text);
}
