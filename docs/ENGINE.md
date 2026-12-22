# Engine rules

These rules decide what "a plan that works" means. They are product decisions, so change them here first.
`tests/core/reference.ts` is a slow, separate implementation of this page. The tests compare the two.

1. **Days.** Only working days count. A task takes the number of working days between its planned start and end, and at least one. That length belongs to the task, not to the person. Days its owner is away are skipped over, so marking someone away pushes their work later. A task planned only on days off (a Saturday event) stays where it is unless something pushes it. Then it takes one working day.
2. **Nothing starts earlier than planned** unless an accepted change frees it, and even then never before today. A change frees the tasks linked after it, and the task its owner had planned directly behind it, by at most the days it saves them. If the date can be met with nobody starting early, nobody does. Otherwise the freed tasks start early by the fewest days that work. A repair pulls work back to the plan. It does not silently rush people.
3. **Order.** A task starts after everything in `blockedBy` has ended, on the next working day. If the plan already lets a task start before its blocker ends, the same number of overlapping days is kept, because that is how the team planned it. If the blocker has become too short for that, the task starts with it, not before it, unless the plan already had it earlier.
   - A skipped task takes no time. What came after it now waits for what came before it. Dropping the review does not let printing start before the design is done. Only an overlap that these two tasks had in the plan is kept, not one the dropped task had.
   - An `overlap` change lets the task start as soon as the other one has started, not before.
4. **One person, one thing.** Two tasks of the same person that did not overlap in the plan may not overlap afterwards. Work that is already running comes first. After that each person keeps the planned order of their work (planned start, then planned end, then key). A task planned later may go first only if it fits completely into a gap, or if the earlier one has to wait for it. If two tasks would keep pushing each other back in a circle, the one that already made room stays, and the other works around it. Pairs that already overlapped in Jira are left alone, because that is how the team planned it.
5. **Handover.** The new owner does the task in the first gap of their own work that is long enough. It never moves their other tasks: none of them may end later than with the same changes without the handovers to that person. That also counts when one of their tasks waits for the one they take over. If that can't be kept, the handover is not possible. If the gap comes too late, the handover does not save the date. The new owner needs as many working days as the old one. For a running task they take over the days that are left, from today.
6. **Done tasks never move. Running tasks never move their start.** A finished task blocks nobody and cannot slip. A task that is not finished cannot end before today, and a task that has not started cannot start before today, whatever Jira says.
7. **Goals.** A goal needs the tasks it lists and everything those tasks wait for. It is met when all of them that are not skipped have ended on or before its date. A repair may not make a protected goal miss its date, or miss it by more than the slip alone already does. If the slip alone makes a protected goal late, the result says so, in `without.alsoLate`, and in a repair's `alsoLate` if it stays late.
8. **Minimal.** In every repair shown, each change is necessary: without it the date is missed, or a protected goal is hurt.
9. **Cost** is ordered: least total hurt, then fewest people still to ask, then least money, then fewest changes, then the option ids, so the same input always gives the same answer. Money is added up exactly, to four decimals.
10. **Different.** At most three repairs: cheapest, fewest people to ask, nothing dropped (no `skip`). If two are the same set, show it once with both labels.
11. **Answers.** A no removes that option. A yes keeps it available and asks nobody again. A counter-offer replaces the option by the offer, which counts as already agreed by that person. An option needs a yes from everyone in `ask`. Only people in `ask` can answer. If someone answers twice, the later answer counts.
   - An answer needs a time with "Z" or an offset. If the order of one person's answers can't be told from their times, the most careful one counts: a no before an offer, an offer before a yes. Answers of other people are not affected.
   - An offer that somebody changes is a new offer. A yes to the old one does not count for it, so the others are asked again. Sending the same offer twice changes nothing.
12. **Impossible** is a real answer: give the earliest finish any allowed set reaches, and the smallest single extra change that would save the date, as a question for a person. `needDays` is how many days shorter that task would have to be in total, instead of any recorded change to it.
13. **Exact.** The search proves its result. If a plan has too many options to finish the search, say so through an error the page can show. Never return a guess as if it were proven.
14. **Conditions.** An option with `onlyWith` counts only when every option it names is in the same repair and agreed. Conditions can chain: Priya says yes if the training moves, and Mei moves the training if Leo sends the figures. The search finds the whole chain. If conditions contradict each other or go in a circle that nobody can start, say which ones. A circle where each only needs the other is fine: both hold together.
   - Taking an option out of a repair also takes out everything that was only agreed on condition of it. That is what `needed` measures.
   - If the option a condition names is refused, or replaced by a counter-offer, the condition no longer holds. The person agreed to something else, so they have to be asked again.
   - `proof.contradictions` names the smallest set that can't hold together, and why.
15. **Later.** A `later` change moves a task back by that many working days to free its owner. It may not make any goal miss its date. It cannot be used on a task that has started.
16. **Changes that exclude each other.** A repair uses at most one of shorten, skip and handover on the same task. Two ways to shorten a task may be the same saving told twice, and one person's promise to be quicker does not bind the person who takes over. A skipped task cannot also move or overlap, nothing can overlap with a skipped task, and a task cannot move to two different days.
17. **Slips.** A slip says how many working days later than planned the task ends. It counts from the plan, so days already lost by not having started are part of it, and a second slip for the same task replaces the first. Delays from blockers come on top. A negative slip makes the task shorter, but frees nobody else to start early. Part days count as whole days.

## What the proof counts

- `possible` is how many combinations the usable options allow under rules 14 and 16, including "change nothing".
- `checked` is how many of them were looked at one by one. The rest were ruled out in groups. When a combination fails, the engine works out which tasks make it fail. Adding options that touch none of those tasks fails for the same reason, so those are not tried. The others left out cost more than a repair that works, or miss the date even if every option is used at once and nobody is ever busy.

The search counts its work, not the time, so a plan gets the same answer on a slow machine as on a fast one. If the work runs out before the proof is done, the answer is the error `too-many-options`. If only the extra questions below run out of work, the proven answer is given with `questionsCut`. `nearMisses` are examples, not part of the proof, so there may be fewer of them on a very large plan.

## Questions worth asking

`wouldHelp` and `worthAsking` are one more task being shorter, on top of the options there are. Nobody recorded or answered them, so they are questions.

- `wouldHelp` (impossible): the tasks where the fewest days would save the date.
- `worthAsking` (plans): for each task, the fewest days that would leave a repair that hurts less, not counting what the new favour costs. `hurtThen` is what is left. Best first. Never more than half of the task, and never a task whose owner has already answered about its length.

## Evidence

Suggestions are questions. Each one names the tasks behind it. The thresholds are in `core/evidence.ts`:

- **Shorten**: at least 3 finished tasks of the same type, and three out of four of them took fewer days than this one is planned for. The suggestion goes down to the days that three out of four stayed within, not to the best case. Never for a task that is already known to be late.
- **Hand over**: the other person finished at least 3 tasks of the same type, is not away and has no other work on the planned days.
- **Skip**: nothing waits for the task, no goal needs it, and at least half of the open tasks have links. Without links in use, "nothing waits for it" means nothing.

## Input that is not clean

`tidyPlan` is the boundary. A task with one date is read as a one-day task. A task with no dates is left out and its links are joined up. Each such choice comes back as a note the page can show. Loops in the links, a goal without tasks and unreadable dates stop the engine with a `PlanError` that has a `code`, a sentence for the user and the task keys.
