# Fleet (working name)

See every running Claude Code agent across your repositories and worktrees, and know at once when one needs you.

> **Status: early development (M3).** Screenshots come later; they will be taken from the fake agent source, never from real work.

## What you get

| Moment | Where |
|---|---|
| Does anything need me? Is anything still busy? | Status bar: `✻ 3 running`, and `? 1 needs you` on a warning background when an agent waits. |
| An agent needs me: who, what, where? | The amber strip at the top of the agent view, with **Open chat**. |
| Follow one agent | Click a ribbon to expand it: where it runs, progress, health, last steps, subagents. Pin it to keep it open. |
| What finished? What broke? | **history** in the view's footer, with reasons. |
| How did today go? | Click the badge in the footer: Shipped, Success %, Streak, Fastest, Agent time, and **Copy badge as Markdown**. |

Open the view with **Fleet: Open agent view** or by clicking the status bar. It is an editor tab, so **Move into New Window** puts it on another screen.

## States

| Icon | State | Meaning |
|---|---|---|
| ✻ coral | Running | The agent works. |
| ✻ teal | Near done | Running, with 75% or more of its tasks done. Only with a task list. |
| ? amber | Needs you | Claude waits for your answer or a permission. |
| ⏸ grey | Quiet | Running, but no step for 25 seconds or more (a setting). |
| ✓ green | Shipped | Finished successfully. Shown for 4 seconds, then in history. |
| ✕ red | Failed | Ended with an error. |

**Running count**: running, near done, quiet, and needs you. **Today**: since local midnight.

## Keys

When the agent view has focus: `j`/`k` move, `Enter` expand, `p` pin, `a` allow, `d` deny, `o` change order, `s` sessions or agents, `g` by repo or flat, `/` filter, `Esc` close the filter. Typing in the filter, and shortcuts with Cmd, Ctrl, or Alt, never trigger these keys. Each key is also a command ("Fleet: Agent view: …") with no default binding, so you can bind your own keys.

## Open chat

For a session in a folder of this window, **Open chat** opens it in the official Claude Code chat. For a session in another folder, it opens a terminal that resumes the session there (`claude --resume`).

**Stop** shows only for background sessions from `claude agents`.

## Setup

The extension works alone: it reads `claude agents --json --all`, so it sees your running sessions and whether they are busy. While the Claude plugin is missing, the view shows a setup chip (`◐ 1/3 ready`) and one line with what you miss. **Fleet: Check setup** or the chip opens the setup card, with the exact commands and an **Install** button. Nothing installs without your click. You can hide the chip; it comes back only if something gets worse.

## Settings

| Setting | Default | Meaning |
|---|---|---|
| `fleet.streak` | `calendar` | How the streak counts: `calendar` days, or `workdays` (weekends neither break nor add). |
| `fleet.quietAfterSeconds` | `25` | An agent with no step for this long shows as quiet. |
| `fleet.experimental.answerFromView` | `false` | Shows **Allow** and **Deny** for permission prompts in the needs-you strip, next to the full request. Claude Code's own dialog keeps working; the first answer wins. Off until it is checked with interactive sessions. |
| `fleet.marketplaceSource` | `bnayae/claude-for-vs-code` | Where setup adds the plugin marketplace from: GitHub `owner/repo`, a git URL, or a local folder. Only your user settings count, never a workspace's. |

## Commands

| Command | What it does |
|---|---|
| Fleet: Open agent view | Opens the agent view tab. |
| Fleet: Go to the first agent that needs you | Opens the view at the first waiting agent. |
| Fleet: Check setup | Opens the setup card. |
| Fleet: Show service state | Writes the agents Fleet sees to the "Fleet" output channel. |

## Badge

The badge card copies a [shields.io](https://shields.io) badge as Markdown, for example `![agents](https://img.shields.io/badge/agents-12%20shipped%20%C2%B7%2092%25-d97757)`. Fleet never loads or sends it; it only goes somewhere if you paste it. Daily numbers are kept in `~/.claude-fleet/stats.json` so the streak survives restarts.

## Add-ons

Other extensions can add session openers, agent actions, avatars, badge stats, and agent sources through Fleet's API (version 1). Fleet's own Open chat, Stop, and avatars use the same API. See the [example add-on](https://github.com/bnayae/claude-for-vs-code/tree/main/extensions/example-addon).

## Privacy

Fleet runs on your machine only. It sends nothing to any server. The Fleet service listens on `127.0.0.1` only and needs a token stored in `~/.claude-fleet/service.json`, readable only by you.

## Not made by Anthropic

Fleet works beside the official Claude Code extension. It does not replace its chat.
