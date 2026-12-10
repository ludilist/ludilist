import type { NamedRef } from '../sources';
import type { PublisherItem } from '../wikidata/parse';
import type { Company } from './parse';

// Legal forms and words that every publisher's name may carry or drop: "Ravensburger Spieleverlag GmbH" is Ravensburger.
const GENERIC = new Set(
  'gmbh ag kg co inc ltd llc corp corporation company sa srl bv the verlag spieleverlag spiele spiel games game editions edition publishing'.split(
    ' ',
  ),
);

/** A name's significant words: no accents, case, punctuation or generic words. */
export function words(name: string): string[] {
  return name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w && !GENERIC.has(w));
}

const contains = (whole: string[], part: string[]) => part.length > 0 && whole.some((_, i) => part.every((w, j) => whole[i + j] === w));

/**
 * Whether a name stands for one of these names: the same significant words, or its words found in a row within one
 * ("Kosmos" in "Franckh-Kosmos"). A brand named otherwise ("Blatz" for Schmidt Spiele) does not, nor a longer name
 * ("Eagle-Gryphon Games" is not Eagle Games).
 */
export function namesMatch(name: string, names: string[]): boolean {
  const own = words(name);
  if (own.join('').length < 3) return false;
  return names.some((other) => {
    const theirs = words(other);
    return contains(theirs, own);
  });
}

// Human, game, board game, video game, disambiguation page, city, human settlement, country, sovereign state.
const NOT_PUBLISHERS = new Set(['Q5', 'Q11410', 'Q131436', 'Q7889', 'Q4167410', 'Q515', 'Q486972', 'Q6256', 'Q3624078']);

const toRef = (company: Company, item: PublisherItem): NamedRef => ({
  name: item.name,
  bggId: item.bggId,
  wikidata: item.id,
  ...(company.name === item.name ? {} : { writtenAs: company.name }),
});

/**
 * The publisher an infobox names: the item its link leads to, when the name matches it; otherwise the one publisher
 * of the game on Wikidata matching the name; otherwise the name alone. A link to a parent company keeps its brand apart.
 */
export function publisherRef(company: Company, linked: PublisherItem | undefined, gamePublishers: PublisherItem[]): NamedRef {
  if (linked && !linked.kinds.some((k) => NOT_PUBLISHERS.has(k)) && namesMatch(company.name, linked.names)) return toRef(company, linked);
  const matching = gamePublishers.filter((p) => namesMatch(company.name, p.names));
  return matching.length === 1 ? toRef(company, matching[0]!) : { name: company.name };
}
