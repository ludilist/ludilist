import { AGE_STEPS, PLAYER_STEPS, PLAYTIME_STEPS } from './tracks';

/**
 * Search criteria of the game list, carried by the address (`?q=azul&players=2`) so every search can be shared and cached.
 * The parameter names are the same in every language.
 */
export type Filters = {
  /** Part of the game's name, in the page's language or its original name. */
  q?: string;
  /** Playable at this player count (8 means 8 or more). */
  players?: number;
  /** Lasts at most this many minutes. */
  time?: number;
  /** Suits a child of this age. */
  age?: number;
  /** Published from this year… */
  from?: number;
  /** …up to this year. */
  to?: number;
};

/** Criteria parameters, in the order of every list address: always before `page`, which robots.txt relies on. */
export const FILTER_PARAMS = ['q', 'players', 'time', 'age', 'from', 'to'] as const;
const MAX_QUERY_LENGTH = 100;
const FIRST_YEAR = 1000;
const LAST_YEAR = 2100;

const wholeNumber = (value: string | null) => (value !== null && /^\d{1,5}$/.test(value) ? Number(value) : undefined);
const oneOf = (steps: readonly number[], value: string | null) => {
  const n = wholeNumber(value);
  return n !== undefined && steps.includes(n) ? n : undefined;
};
const year = (value: string | null) => {
  const n = wholeNumber(value);
  return n !== undefined && n >= FIRST_YEAR && n <= LAST_YEAR ? n : undefined;
};

/** Criteria read from the address. Anything invalid is dropped: that criterion is simply inactive. */
export function parseFilters(params: URLSearchParams): Filters {
  const q = params.get('q')?.replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY_LENGTH);
  let from = year(params.get('from'));
  let to = year(params.get('to'));
  if (from !== undefined && to !== undefined && from > to) [from, to] = [to, from];
  const filters: Filters = {
    q: q || undefined,
    players: oneOf(PLAYER_STEPS, params.get('players')),
    time: oneOf(PLAYTIME_STEPS, params.get('time')),
    age: oneOf(AGE_STEPS, params.get('age')),
    from,
    to,
  };
  return Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== undefined));
}

export const hasFilters = (filters: Filters) => FILTER_PARAMS.some((key) => filters[key] !== undefined);

/** The query string of a list address: `""` for the plain first page. */
export function filtersQuery(filters: Filters, page = 1): string {
  const params = new URLSearchParams();
  for (const key of FILTER_PARAMS) if (filters[key] !== undefined) params.set(key, String(filters[key]));
  if (page > 1) params.set('page', String(page));
  const query = params.toString();
  return query ? `?${query}` : '';
}
