# The Forge side

How Still On reads and changes Jira. The rules for calculating a plan are in `ENGINE.md`; the calls the page makes are in `core/api.ts`.

## What gets installed

| Where | Module | What it does |
| --- | --- | --- |
| Project navigation | `jira:projectPage` | The Still On page |
| Sidebar of a task | `jira:issueContext` | The question to that task's owner, with a small "Question" or "Agreed" label |
| Background | `trigger` on changed tasks | Notices an end date that moved, and says so once on the task |
| Background | `scheduledTrigger`, once a day | Finds tasks that should have started or finished by now |
| Rovo | `rovo:agent` with four actions | Check a delay, list repairs, start asking, see who agreed |
| Other AI agents | `rovo:mcp` with the same four | The same, for agents outside Atlassian |

The task sidebar uses `issueContext`, not `issuePanel`, because a panel has to be added to each task by hand.

### Permissions

| Scope | Why |
| --- | --- |
| `read:jira-work` | Read tasks, links, history and what the person may do |
| `write:jira-work` | Save agreed dates, owners and links, ask on tasks, make the sample |
| `read:jira-user` | Names and time zone |
| `storage:app` | Options, answers and what undo needs |
| `read:space:confluence`, `write:page:confluence` | Write the decision down, if Confluence is there |

Jira is required and Confluence is optional. The decision page is written only into a space that has the project's own key, and only if the plan touches no other project. Any other space could have readers who were never meant to see it. Without a page everything works, and the history in Still On is the record.

None of these needs an organisation admin; a site admin can install the app. Teamwork Graph is left out on purpose: its scopes [need an organisation admin](https://developer.atlassian.com/platform/teamwork-graph/limitations-and-considerations/), and an app can't create the goals it would read, so on an empty site it would show nothing.

## How a save works

1. Read everything again. If a task changed since people agreed, stop, name the tasks, and drop only the agreements about those tasks.
2. Check the person's permissions for every change before the first write.
3. Store what is about to be written, as a new version of the rescue. Writing a version fails if somebody already wrote it, so two saves can't run at once.
4. Write to Jira as the person, one request per task.
5. If a write fails, put back what was written, but never a value somebody else changed meanwhile.
6. Store the new agreed dates, mark the rescue as saved, then comment on each changed task and write the Confluence page.

**When a save stops halfway.** A function can be killed after any step, and Jira can go down after any write. Until the save is finished, every reader treats our own half-written changes as not written yet. So nobody is told that "dates moved in Jira" when it was us, no answer is dropped, and saving again finishes what is missing. A save that died can be continued after 60 seconds. `tests/forge/save.test.ts` stops a save at every single step, in both ways, and finishes it each time.

**Undo** restores the old values for 7 days. It leaves alone whatever a person changed after the save, and lists it.

**Skipped tasks** keep their links in Jira and get the label `skipped-by-still-on`. What came after a skipped task waits for what came before it, also once somebody closes it.

## What an AI can't do

`handle` in `src/calls.ts` lets an AI look, calculate and start the asking. It refuses answering, saving, undoing and changing options. Who is asking comes from Atlassian, never from what the agent passes in. Everything typed by people is returned as data, with a reminder not to follow instructions in it.

## What comments say

Everybody who can open a task reads its comments, so they are only about that task and the date at stake. They never name another task, the plan, a reason or a cost. Those are in Still On, which knows who may see what. A comment is written only where the person it is written for may comment, too.

## What a person can't see

The plan is read twice: as the person and as the app. Hidden tasks count in the calculation, so the dates are right, but `src/hide.ts` removes every trace of them and the page says the picture is incomplete. Asking and saving need somebody who can see all of it.

## Trying it

1. Open the install link as a site admin and pick a site with Jira.
2. Open any project where you may create tasks, then **Still On** in its navigation.
3. Add the sample launch. It makes 28 tasks in the open project in a few short steps. Its people are made up, so no accounts are created and one person can play every role.
4. Say that "Print the boxes" is four days late, pick a repair, answer for each person, save, look at the tasks in Jira, undo.
5. Remove the sample. Only tasks that were recorded when the sample made them are deleted. Copies, and tasks from a call that died before it could record them, stay and are named. A decision page in Confluence stays, because the app has no permission to delete pages.

The sample goes into the open project because creating a project needs the "Manage Jira global settings" permission at install and a Jira admin afterwards.

## Deploying

```
npm ci
npm test && npm run typecheck
forge lint
forge deploy -e development
forge install --upgrade -e development -p Jira -s <your-site>.atlassian.net
```

`static/app/dist` has to hold the built page first. It is not in git. When sharing the app, tick only Jira as the app to install onto; ticking Confluence too limits it to sites that have both.

For agents outside Atlassian, an admin has to turn the tools on first: Atlassian Administration > Apps > Sites > the site > Connected apps > Still On.

## What real Jira did differently

The tests run against a fake Jira (`tests/forge/fake.ts`). Each difference found on a real site went into it.

| Expected | Real |
| --- | --- |
| Missing storage keys are reported as `NOT_FOUND`, as documented | `KEY_NOT_FOUND` |
| Stored objects come back as written | Their keys come back in another order, so comparing them as text finds changes that aren't there |
| Editing a date needs the field on the project's screen | Creating does, editing doesn't. The sample sets dates right after creating |
| New tasks have no owner unless one is given | Jira gives them to the project lead unless told not to |
| Action descriptions can be of any length | Deploying refuses more than 255 characters |

## Limits

- A plan can have 500 tasks. One save can change 200 values.
- Jira can deliver a change up to three minutes late, so a slip isn't noticed at once.
- If a save dies during a handover, the old owner may show up as "Someone" until it is finished, unless they own another task in the plan.
- Forge's free allowance is counted per app and month. Storage is the tightest part (0.1 GB read, 0.1 GB written), so the page shouldn't reload the plan on a timer.
