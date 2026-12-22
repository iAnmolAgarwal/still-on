# Privacy

Effective date: 22 December 2026

Still On is an app for Jira Cloud, made by an individual developer. It runs entirely on Atlassian Forge. It has no server of its own, sends nothing to outside addresses and has no ads or trackers.

## What it reads

Still On reads the tasks in the plans you make: titles, dates, status, assignees, links between them and what similar finished tasks changed. It shows you only what you may see in Jira. If a plan depends on a task you can't see, it counts that task, doesn't name it and tells you that your picture is incomplete.

## What it stores

In Atlassian's Forge storage, for each Jira site:

- your plans: their name, their date and the keys, titles and dates of their tasks
- the changes people offered, with what they cost and what would be lost
- the questions, the answers and any reason somebody typed
- a history of what happened in a plan
- Atlassian account IDs, to know who was asked and who answered

It doesn't store names, email addresses or pictures of Jira users. When you open a page, Jira gives the names. Please don't type private details into a reason, because others on the plan can read it.

## What it writes in Jira and Confluence

Still On writes its questions and results as comments on tasks. It changes dates, links, assignees and skipped tasks only when somebody saves a plan that everyone in it has agreed to. If a Confluence space has the same key as the Jira project, saving also writes the decision there, with the names of the people who agreed. Everyone who can open that task or space can read this.

## AI

No AI model calculates or decides anything in Still On. If you use the Still On agent in Rovo, or connect your own AI agent through Atlassian MCP, that agent receives the answers of the tools it calls. Then the terms of Atlassian or of your agent's maker apply to it.

## Logs

If something fails, a technical message with task or plan IDs goes to the app's log at Atlassian. The developer can read this log to find mistakes.

## Deleting it

"Remove the sample" deletes the sample tasks from Jira. When you uninstall the app, Atlassian deletes its storage after [its own retention period](https://developer.atlassian.com/platform/forge/storage-reference/hosted-storage-data-lifecycle/). Comments and Confluence pages stay until somebody deletes them there.

## Questions

Please open an issue at https://github.com/iAnmolAgarwal/still-on/issues. Issues are public, so leave out anything private.
