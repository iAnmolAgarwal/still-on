import type { Gone } from './options';
import type { Answer, Option, PersonId, Repair } from './types';

export interface Standing {
  /** The options that are still open, with counter-offers in place of what they replace. */
  options: Option[];
  /** Who has said yes to which option. */
  yes: Map<string, Set<PersonId>>;
  /** Options that were refused or replaced. */
  gone: Gone;
}

/** A moment that means the same everywhere: a date and a time with "Z" or an offset. Anything else can't be put in order. */
function moment(at: string): number {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(at) ? Date.parse(at) : NaN;
}

const CAREFUL = { no: 0, counter: 1, yes: 2 };

/** The newest answer of one person about one option. If their order is not certain, the most careful one counts. */
function newest(given: Answer[]): Answer {
  const times = given.map((a) => moment(a.at));
  const certain = !times.some(Number.isNaN);
  const order = given.map((_, i) => i);
  order.sort((a, b) => (certain ? times[b] - times[a] : CAREFUL[given[a].verdict] - CAREFUL[given[b].verdict]) || b - a);
  return given[order[0]];
}

/**
 * An id for every offer ever made, in the order they were made, so that an id never changes its meaning.
 * An offer that uses a taken id gets a new one, or it would inherit answers that were given to something else.
 */
function offerIds(options: readonly Option[], answers: readonly Answer[]): Map<Answer, string> {
  const ids = new Map<Answer, string>();
  const taken = new Set(options.map((o) => o.id));
  const last = new Map<string, { terms: string; id: string }>();
  const time = (i: number) => { const t = moment(answers[i].at); return Number.isNaN(t) ? Number.MAX_VALUE : t; };
  for (const i of answers.map((_, k) => k).sort((a, b) => time(a) - time(b) || a - b)) {
    const a = answers[i];
    if (a.verdict !== 'counter') continue;
    const key = JSON.stringify([a.option, a.person]);
    const terms = JSON.stringify([a.offer.id, a.offer.change, a.offer.ask, a.offer.hurt, a.offer.money, a.offer.loses, a.offer.how, a.offer.onlyWith]);
    const before = last.get(key);
    let id = before?.terms === terms ? before.id : a.offer.id;
    if (before?.terms !== terms) {
      for (let k = 1; taken.has(id); k++) id = `${a.option}~${a.person}${k > 1 ? `-${k}` : ''}`;
      taken.add(id);
      last.set(key, { terms, id });
    }
    ids.set(a, id);
  }
  return ids;
}

/** Applies all answers to the options. The same input gives the same result however often it runs. */
export function applyAnswers(options: readonly Option[], answers: readonly Answer[] = []): Standing {
  const ids = offerIds(options, answers);
  const given = new Map<string, Map<PersonId, Answer[]>>();
  for (const a of answers) {
    const people = given.get(a.option) ?? new Map<PersonId, Answer[]>();
    given.set(a.option, people.set(a.person, [...(people.get(a.person) ?? []), a]));
  }
  const standing: Standing = { options: [], yes: new Map(), gone: new Map() };
  const settled = new Set<string>();

  const settle = (option: Option, offeredBy: PersonId | null) => {
    if (settled.has(option.id)) return;
    settled.add(option.id);
    const yes = new Set<PersonId>(offeredBy === null ? [] : [offeredBy]);
    let refused = false;
    const offers: Option[] = [];
    const offerers: PersonId[] = [];
    for (const person of new Set(option.ask)) {
      const own = given.get(option.id)?.get(person);
      if (!own) continue;
      const a = newest(own);
      yes.delete(person);
      if (a.verdict === 'yes') yes.add(person);
      else if (a.verdict === 'no') refused = true;
      else {
        const ask = a.offer.ask.includes(person) ? a.offer.ask : [person, ...a.offer.ask];
        offers.push({ ...a.offer, id: ids.get(a)!, ask, source: 'counter' });
        offerers.push(person);
      }
    }
    if (refused || offers.length > 0) {
      standing.gone.set(option.id, { option, because: offers.length > 0 ? 'replaced' : 'refused' });
    } else {
      standing.options.push(option);
      standing.yes.set(option.id, yes);
    }
    offers.forEach((offer, i) => settle(offer, offerers[i]));
  };
  for (const o of options) settle(o, null);
  return standing;
}

export interface Agreement {
  /** Everybody needed has said yes to every option in the repair. */
  agreed: boolean;
  /** Every question that is still open, in the order of the repair. */
  waiting: { option: string; person: PersonId }[];
  /** Options in the repair that no longer exist because somebody said no or offered something else. */
  gone: string[];
}

/** Where a repair stands, given all answers so far. */
export function agreement(repair: Pick<Repair, 'options'>, options: readonly Option[], answers: readonly Answer[]): Agreement {
  const standing = applyAnswers(options, answers);
  const open = new Map(standing.options.map((o) => [o.id, o]));
  const waiting: Agreement['waiting'] = [];
  const gone: string[] = [];
  for (const id of repair.options) {
    const o = open.get(id);
    if (!o) { gone.push(id); continue; }
    for (const person of new Set(o.ask)) if (!standing.yes.get(id)!.has(person)) waiting.push({ option: id, person });
  }
  return { agreed: gone.length === 0 && waiting.length === 0, waiting, gone };
}
