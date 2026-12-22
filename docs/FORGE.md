# The Forge side

How Still On reads and changes Jira. The rules for calculating a plan are in `ENGINE.md`; the calls the page makes are in `core/api.ts`.

## What gets installed

| Where | Module | What it does |
| --- | --- | --- |
| Project navigation | `jira:projectPage` | The Still On page |
| Sidebar of a task | `jira:issueContext` | The question to that task's owner, with a small "Question" or "Agreed" label |
| Background | `trigger` on changed tasks | Notices an end date that moved, and says so once on the task |
| Background | `scheduledTrigger`, once a day | Finds tasks that should have started or finished by now |
| Rovo | `rovo:agent` with five actions | Check a delay, list repairs, try what a no would do, start asking, see who agreed |
| Other AI agents | `rovo:mcp` with the same five | The same, for agents outside Atlassian. How to connect one, and a skill for it, are in `skills/` |

The task sidebar uses `issueContext`, not `issuePanel`, because a panel has to be added to each task by hand.

### Permissions

| Scope | Why |
| --- | --- |
| `read:jira-work` | Read tasks, links, history and what the person may do |
| `write:jira-work` | Save agreed dates, owners and links, ask on tasks, make the sample |
| `read:jira-user` | Names and time zone |
| `storage:app` | Options, answers and what undo needs |
| `read:space:confluence`, `write:page:confluence` | Write the decision down, if Confluence is there |

Jira is required and Confluence is optional. The decision page is written only into a space that has the project's own key, and only if the plan touches no other project. Any other space could have readers who were never meant to see it. Without such a space everything works, nobody hears about a page, and the history in Still On is the record. If the space is there and the page can't be written, the reply and the history say why.

None of these needs an organisation admin; a site admin can install the app. Teamwork Graph is left out on purpose: its scopes [need an organisation admin](https://developer.atlassian.com/platform/teamwork-graph/limitations-and-considerations/), and an app can't create the goals it would read, so on an empty site it would show nothing.

## How a save works

1. Read everything again. If a task changed since people agreed, stop, name the tasks, and drop only the agreements about those tasks. Somebody who may not edit tasks in the project, or can't see all of the plan, is refused before that.
2. Check the person's permissions for every change before the first write.
3. Store what is about to be written, as a new version of the rescue. Writing a version fails if somebody already wrote it, so two saves can't run at once.
4. Write to Jira as the person, one request per task.
5. If a write fails, put back what was written, but never a value somebody else changed meanwhile.
6. Store the agreed dates of every task in the plan, mark the rescue as saved, then comment on each changed task and write the Confluence page at the same time. Trouble with one doesn't hide the other.

**When a save stops halfway.** A function can be killed after any step, and Jira can go down after any write. Until the save is finished, every reader treats our own half-written changes as not written yet. So nobody is told that "dates moved in Jira" when it was us, no answer is dropped, and saving again finishes what is missing. A save that died can be continued after 60 seconds. `tests/forge/save.test.ts` stops a save at every single step, in both ways, and finishes it each time.

**Undo** restores the old values for 7 days. It leaves alone whatever a person changed after the save, and says so in the reply, in the history and on the task. A link to a task that was deleted since can't come back, so it is listed too.

**One rescue at a time.** A plan has one open rescue. An agent that asks for repairs meanwhile gets the plan people were asked about, with their answers, and no other. Once everyone has agreed, a delay that this plan doesn't count with still gets its warning, which says that an agreed plan is waiting to be saved or dropped. If two people start one at the same moment, one of them is told so and sees the other's.

**A yes counts for the task as it was shown.** If the task changed in Jira after the question was asked, the person sees the change first and answers again.

**Skipped tasks** keep their links in Jira and get the label `skipped-by-still-on`. What came after a skipped task waits for what came before it, also once somebody closes it.

## What an AI can't do

`handle` in `src/calls.ts` lets an AI look, calculate and start the asking. It refuses answering, saving, undoing and changing options. Who is asking comes from Atlassian, never from what the agent passes in. Everything typed by people is returned as data, with a reminder not to follow instructions in it.

**What an agent can start.** `still-on-list-repairs` gives each repair a `proposal`: a short value made from the plan, the task, the delay, the changes with their price, and the people to ask. `startRescue` calculates again and refuses an AI whose value is missing or different, so nothing starts that was never listed or that looks different by now. It doesn't prove that a person agreed, because `personConfirmed` comes from the agent.

**"What if Mei says no?"** `whatIf` in `src/calls.ts` puts the no on a copy of the answers and calculates with the same function as a real answer. It stores nothing. `tests/forge/ai-outside.test.ts` compares its result with what a real no then gives.

**Agents without an open project.** `findPlans` lists the projects that have a plan and keeps those the person may open in Jira, at most 40 projects at a time. With one plan the agent goes on by itself, with several it gets them as choices. No scope was added for this.

**Tool names.** In the development environment Atlassian adds `_development` to each name. The replies therefore speak of "the tool that starts with still-on-list-repairs".

`tests/forge/ai-limits.test.ts` shows in under a second what no AI can do. `tests/agents` lets a real model use the tools.

## What comments say

Everybody who can open a task reads its comments, so they are only about that task, the date at stake and who is asking. They never name another task, the plan, a reason or a cost. The owner's own words, such as "Send the kettles by express van", are used only if they were written down for this task and contain none of that. Those are in Still On, which knows who may see what. A comment is written only where the person it is written for may comment, too.

## What a person can't see

The plan is read twice: as the person and as the app. Hidden tasks count in the calculation, so the dates are right, but `src/hide.ts` removes every trace of them and the page says the picture is incomplete. Asking, reminding, saving and undoing need somebody who can see all of it.

- **People outside the plan's project** can be asked about a task of theirs. They see that question on their own task and can answer it. They see nothing else of the plan, and nobody who wasn't asked gets even that.
- **A search somebody wrote** runs only with the eyes of the person who opens the plan. If the app ran it, "the picture is incomplete" would answer questions about tasks they may not see. Hidden tasks still count if a task in the plan waits for them.
- **Nothing a person may see is kept between calls.** A running function serves the next person with the same memory. Only the list of Jira's date fields is kept, for an hour per site, in storage.

## Trying it

1. Open the install link as a site admin and pick a site with Jira.
2. Open any project where you may create, edit, link and move tasks, then **Still On** in its navigation.
3. Add the sample launch. It makes 28 tasks in the open project in a few short steps. Its people are made up, so no accounts are created and one person can play every role.
4. Say that "Print the boxes" is four days late, pick a repair, answer for each person, save, look at the tasks in Jira, undo.
5. Remove the sample. This needs the right to delete tasks, which new company-managed projects give to nobody, not even to the admin who made them. Without it the page says so before the sample is added. Removing then clears Still On, names the tasks that stay in Jira and says who can delete them. Only tasks that were recorded when the sample made them are deleted. Copies, and tasks from a call that died before it could record them, stay and are named. A decision page in Confluence stays, because the app has no permission to delete pages.

The sample goes into the open project because creating a project needs the "Manage Jira global settings" permission at install and a Jira admin afterwards.

## Deploying

```
npm ci
npm test && npm run typecheck
npm ci --prefix static/app
npm run build --prefix static/app
forge lint
forge deploy -e development
forge install --upgrade -e development -p Jira -s <your-site>.atlassian.net
```

`static/app/dist` holds the built page. It is not in git, so build it before every deploy. When sharing the app, tick only Jira as the app to install onto; ticking Confluence too limits it to sites that have both.

For agents outside Atlassian, an admin has to turn the tools on first: Atlassian Administration > Apps > Sites > the site > Connected apps > Still On.

## The page

`static/app` holds one page for both places. Jira says whether it is the project page or the panel on a task.

| Where | What |
| --- | --- |
| `src/look/` | The dashboard and the panel: every screen, sentence and style |
| `src/data.ts` | The one way to make a call. It always answers, and turns a lost connection into a sentence |
| `src/bridge.ts` | The Forge bridge: calls, and opening other pages |
| `src/flow.ts` | What happens between the calls: adding the sample in steps, opening a plan, having the plans ready |
| `src/preview.tsx` | The same screens on a stand-in without Jira: `npm run dev`, then `/preview.html` |

`npm run check` runs every check on the page. `npm run walk` clicks through the built page in a headless browser, under Forge's security rules, with the real functions on the fake Jira. It needs a headless Chromium: set `CHROME` to it.

Still On is black, whatever Jira looks like, and has a switch to a light look. The choice stays in the browser (`localStorage`). `public/look.js` reads it before anything is drawn.

The page asks for no extra rights in the manifest: no inline scripts or styles, and fonts and pictures are files next to it. Neither module sets a size, so Jira makes the frame as high as the content. Nothing on the page may depend on the height of the frame (`100vh`), or the two would chase each other.

## What real Jira did differently

The tests run against a fake Jira (`tests/forge/fake.ts`). Each difference found on a real site went into it.

| Expected | Real |
| --- | --- |
| Missing storage keys are reported as `NOT_FOUND`, as documented | `KEY_NOT_FOUND` |
| Stored objects come back as written | Their keys come back in another order, so comparing them as text finds changes that aren't there |
| Editing a date needs the field on the project's screen | Creating does, editing doesn't. The sample sets dates right after creating |
| New tasks have no owner unless one is given | Jira gives them to the project lead unless told not to |
| Action descriptions can be of any length | Deploying refuses more than 255 characters |
| Every workflow has an "In Progress" | The template Jira offers first has only "To Do" and "Done". Each sample task carries how far it is meant to be, and that counts until Jira says it is further |
| Whoever makes a project may delete its tasks | In a new company-managed project nobody may |

## How much each step asks

Counted by `tests/forge/requests.test.ts`, which fails when a step asks for more. "Waits" is how many times in a row it waits, because ten requests at the same time take about as long as one. The real project has five tasks; the sample has 28.

| Step | Real project: Jira / storage / waits | Sample: Jira / storage / waits |
| --- | --- | --- |
| Open | 9 / 6 / 7 | 4 / 6 / 6 |
| Try a delay | 8 / 4 / 5 | 3 / 4 / 4 |
| Start asking | 10 / 10 / 12 | 7 / 10 / 11 |
| Answer | 7 / 7 / 8 | 3 / 7 / 7 |
| Save | 14 / 12 / 18 | 16 / 12 / 19 |

Checking a delay from Rovo takes 9 / 6 / 7, a confirmed start 14 / 14 / 18, and one changed date in the background 3 / 4 / 5.

## Limits

- A plan can have 500 tasks. One save can change 200 values. A rescue that gets too large to store is refused before anything changes in Jira.
- A delay in another project shows up on the page, but gets no comment there, because the readers of that task may not know about the plan.
- In a plan with its own search, a new task is noticed in the background only after somebody has opened the plan once.
- When a task in another project gets a new owner, they find the question on it only after the next answer, reminder or save.
- Finished work leaves a plan 60 days after it was finished, once its search no longer finds it. Tasks somebody ticked by hand stay.
- Opening a plan stores what changed in Jira. The stored plan is read again right before that, but storage can't do both in one step. If a save finishes in exactly that moment, the dates people agreed to can get lost, and a task shows as late although everybody agreed.
- How long finished work took is read from Jira every time, because it may contain tasks not everybody can see.
- Old rescues stay in storage, except those of a removed sample. So do the notes about which delay was already mentioned on a task.
- Jira can deliver a change up to three minutes late, so a slip isn't noticed at once.
- If a save dies during a handover, the old owner may show up as "Someone" until it is finished, unless they own another task in the plan.
- Forge's free allowance is counted per app and month. Storage is the tightest part (0.1 GB read, 0.1 GB written), so the page shouldn't reload the plan on a timer.
