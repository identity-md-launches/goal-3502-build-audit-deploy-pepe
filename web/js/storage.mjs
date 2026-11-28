// Local practice records: personal best + top-10 practice ranking.
// Practice results are local to this browser and are never sent anywhere:
// they are kept apart from the verified (paid) weekly leaderboard by design.

export const STORAGE_KEY = 'peperun.practice.v1';
export const RANK_SIZE = 10;

function memoryStore() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
}

export function safeStorage(candidate) {
  try {
    const s = candidate || globalThis.localStorage;
    if (!s) return memoryStore();
    const probe = '__peperun_probe__';
    s.setItem(probe, '1');
    s.removeItem && s.removeItem(probe);
    return s;
  } catch {
    return memoryStore();
  }
}

export class PracticeRecords {
  constructor(storage) {
    this.storage = safeStorage(storage);
    this.data = this.load();
  }

  load() {
    try {
      const raw = this.storage.getItem(STORAGE_KEY);
      const d = raw ? JSON.parse(raw) : null;
      if (d && Array.isArray(d.runs)) {
        return {
          best: Math.max(0, Number(d.best) || 0),
          runs: d.runs.filter((r) => r && Number.isFinite(r.distanceMm)).slice(0, RANK_SIZE),
          plays: Math.max(0, Number(d.plays) || 0),
        };
      }
    } catch { /* corrupted → reset */ }
    return { best: 0, runs: [], plays: 0 };
  }

  save() {
    try { this.storage.setItem(STORAGE_KEY, JSON.stringify(this.data)); } catch { /* quota */ }
  }

  get best() { return this.data.best; }
  get ranking() { return this.data.runs.slice(); }
  get plays() { return this.data.plays; }

  // Records a finished run; returns { newBest, rank } (rank 0 = outside the top list).
  record({ distanceMm, tick, seed, at = Date.now() }) {
    const entry = { distanceMm: Math.max(0, Math.floor(distanceMm || 0)), tick: tick | 0, seed: String(seed), at };
    const newBest = entry.distanceMm > this.data.best;
    if (newBest) this.data.best = entry.distanceMm;
    this.data.plays += 1;
    const runs = this.data.runs.concat([entry]);
    // Higher distance first; ties → earlier run keeps the higher rank.
    runs.sort((a, b) => b.distanceMm - a.distanceMm || a.at - b.at);
    this.data.runs = runs.slice(0, RANK_SIZE);
    const idx = this.data.runs.indexOf(entry);
    this.save();
    return { newBest, rank: idx >= 0 ? idx + 1 : 0 };
  }

  reset() {
    this.data = { best: 0, runs: [], plays: 0 };
    this.save();
  }
}
