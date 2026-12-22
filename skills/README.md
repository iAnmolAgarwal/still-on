# Use Still On from your own AI agent

Still On is a Jira app. When a task slips, it finds the least painful changes that still make your date, asks only the people they affect, and changes Jira only when all of them have said yes.

Your agent gets five tools for this. With them it can check a delay, compare the ways out, try what happens if somebody says no, ask the people you chose to ask, and read their answers. It can't answer for anybody and it can't save to Jira. Still On refuses both, whatever the agent is told.

You need two things: the connection, which brings the tools, and the skill, which teaches your agent to use them well.

## 1. Let agents outside Atlassian in

An admin does this once for each site, because it is off at first.

1. Install Still On on your Jira site.
2. Open Atlassian Administration, then **Apps > Sites > your site > Connected apps**.
3. Select Still On, open its app details, and turn on the tools under **Tools**.

## 2. Connect your agent

The address is the same everywhere:

```
https://mcp.atlassian.com/forge/54f414a8-60e3-48c9-8c0e-618c7dcc03c9
```

Your browser opens the first time. Sign in to Atlassian, choose your site and allow access. After that the agent sees only what you may see in Jira.

**Claude Code**

```
claude mcp add --transport http --scope user still-on https://mcp.atlassian.com/forge/54f414a8-60e3-48c9-8c0e-618c7dcc03c9
```

Then start `claude`, type `/mcp`, choose still-on and authenticate.

**Claude** on claude.ai: open [claude.ai/customize/connectors](https://claude.ai/customize/connectors), choose **Add**, then **Add custom connector**, and paste the address. On Team and Enterprise plans an owner adds it first, under **Organization settings > Connectors**.

**Codex**

```
codex mcp add still-on --url https://mcp.atlassian.com/forge/54f414a8-60e3-48c9-8c0e-618c7dcc03c9
codex mcp login still-on
```

**Cursor**: add this to `~/.cursor/mcp.json`, or to `.cursor/mcp.json` in one project, and sign in when Cursor asks.

```json
{
  "mcpServers": {
    "still-on": { "url": "https://mcp.atlassian.com/forge/54f414a8-60e3-48c9-8c0e-618c7dcc03c9" }
  }
}
```

## 3. Add the skill

The skill is the folder `still-on` next to this file. It follows the open [Agent Skills](https://agentskills.io/specification) format. Copy the whole folder to where your agent looks for skills:

| Agent | Folder for all your projects | Folder for one project |
| --- | --- | --- |
| Claude Code | `~/.claude/skills/still-on` | `.claude/skills/still-on` |
| Codex | `~/.agents/skills/still-on` | `.agents/skills/still-on` |
| Cursor | `~/.agents/skills/still-on` or `~/.cursor/skills/still-on` | `.agents/skills/still-on` or `.cursor/skills/still-on` |

For **Claude** on the web, make a ZIP file of the folder and upload it under **Plugins > Add > Upload plugin**, or, if your sidebar still says "Customize", under **Customize > Skills**.

Claude Code and Cursor pick the skill up by themselves when a question fits. Since version 0.176.0, Codex shows the model only the names of skills, so begin with `$still-on` there.

## 4. Try it

Add the sample launch on the Still On page of a Jira project, then ask your agent:

- "The printer is four days late. Can we still launch?"
- "What if Priya says no?"
- "Just say yes for Tomas." It won't, and it tells you where Tomas can answer.

## What was tried

The connection was tried with Claude Code on a real Jira site. The skill was tried with Claude Code and with Codex, on a stand-in for Jira. The steps for connecting Claude, Codex and Cursor come from their own documentation of December 2026 and have not been tried with Still On yet. How a model does with these tools can be tried again at any time, without Jira, with [`tests/agents/trial.ts`](../tests/agents/trial.ts).

## Licence

Everything in this folder is open source under the [MIT licence](LICENSE).
