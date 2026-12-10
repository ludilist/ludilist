/**
 * Box tracks of the record sheet: a picture of a value, read at a glance.
 * The exact value is always shown in text beside the track, so a box never stands in for the figure.
 */
export type BoxState = 'full' | 'part' | 'blank' | 'none';
export type Box = { label: string; state: BoxState };

export const PLAYER_STEPS = [1, 2, 3, 4, 5, 6, 7, 8];
export const PLAYTIME_STEPS = [15, 30, 45, 60, 90, 120, 180];
export const AGE_STEPS = [4, 6, 8, 10, 12, 14, 16, 18];

const unknown = (labels: string[]): Box[] => labels.map((label) => ({ label, state: 'none' }));

/** Each step covers the values above the previous step up to itself; the last one has no upper bound. */
function rangeTrack(steps: number[], labels: string[], min: number | null, max: number | null): Box[] {
  const low = min ?? max;
  const high = max ?? min;
  if (low == null || high == null) return unknown(labels);
  return steps.map((step, i) => {
    const above = i === 0 ? -Infinity : steps[i - 1]!;
    const upTo = i === steps.length - 1 ? Infinity : step;
    return {
      label: labels[i]!,
      state: high > above && low <= upTo ? 'full' : 'blank',
    };
  });
}

const openEnded = (steps: number[]) => steps.map((s, i) => (i === steps.length - 1 ? `${s}+` : String(s)));

export const playersTrack = (min: number | null, max: number | null) => rangeTrack(PLAYER_STEPS, openEnded(PLAYER_STEPS), min, max);

export const playtimeTrack = (min: number | null, max: number | null) => rangeTrack(PLAYTIME_STEPS, openEnded(PLAYTIME_STEPS), min, max);

/** Steps from the minimum age up are full; a minimum age between two steps hatches the lower one. */
export function ageTrack(minAge: number | null): Box[] {
  const labels = AGE_STEPS.map(String);
  if (minAge == null) return unknown(labels);
  const last = AGE_STEPS.length - 1;
  return AGE_STEPS.map((step, i) => {
    const next = AGE_STEPS[i + 1];
    const cut = next != null && step < minAge && minAge < next;
    return {
      label: labels[i]!,
      state: step >= minAge || i === last ? 'full' : cut ? 'part' : 'blank',
    };
  });
}
