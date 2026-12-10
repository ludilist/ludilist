/** Minimum score required in every Lighthouse category (see AGENTS.md). */
export const MIN_SCORE = 95;

export type Scores = Record<string, number>;

/** Per-category median across runs: a single slow run is ignored, a lasting regression is not. */
export function medianScores(runs: Scores[]): Scores {
  const median = (values: number[]) => {
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  };
  return Object.fromEntries(Object.keys(runs[0]!).map((k) => [k, median(runs.map((r) => r[k]!))]));
}

export function belowThreshold(scores: Scores): [category: string, score: number][] {
  return Object.entries(scores).filter(([, s]) => s < MIN_SCORE);
}
