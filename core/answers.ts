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

/** The answers that count: from people who were asked, the latest per person and option. */
function latest(answers: readonly Answer[]): Map<string, Map<PersonId, Answer>> {
  const times = answers.map((a) => Date.parse(a.at));
  const order = answers.map((_, i) => i);
  // Stored answers may come back in any order, so go by their time if every one has a readable time.
  if (times.every((t) => !Number.isNaN(t))) order.sort((a, b) => times[a] - times[b] || a - b);
  const byOption = new Map<string, Map<PersonId, Answer>>();
  for (const i of order) {
    const a = answers[i];
    if (!byOption.has(a.option)) byOption.set(a.option, new Map());
    byOption.get(a.option)!.set(a.person, a);
  }
  return byOption;
}

/** Applies all answers to the options. The same input gives the same result however often it runs. */
export function applyAnswers(options: readonly Option[], answers: readonly Answer[] = []): Standing {
  const byOption = latest(answers);
  const standing: Standing = { options: [], yes: new Map(), gone: new Map() };
  const taken = new Set(options.map((o) => o.id));

  const settle = (option: Option, offeredBy: PersonId | null) => {
    const given = byOption.get(option.id);
    const yes = new Set<PersonId>(offeredBy === null ? [] : [offeredBy]);
    let refused = false;
    const offers: { offer: Option; by: PersonId }[] = [];
    for (const person of option.ask) {
      const a = given?.get(person);
      if (!a) continue;
      yes.delete(person);
      if (a.verdict === 'yes') yes.add(person);
      else if (a.verdict === 'no') refused = true;
      else offers.push({ offer: a.offer, by: person });
    }
    if (refused || offers.length > 0) {
      standing.gone.set(option.id, { option, because: offers.length > 0 ? 'replaced' : 'refused' });
    } else {
      standing.options.push(option);
      standing.yes.set(option.id, yes);
    }
    for (const { offer, by } of offers) {
      // An offer under a used id would inherit answers that were given to something else.
      let id = offer.id;
      for (let k = 1; taken.has(id); k++) id = `${option.id}~${by}${k > 1 ? `-${k}` : ''}`;
      taken.add(id);
      const ask = offer.ask.includes(by) ? offer.ask : [by, ...offer.ask];
      settle({ ...offer, id, ask, source: 'counter' }, by);
    }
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
