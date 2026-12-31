# Install Herd

Herd shows every Claude Code session on your machine in one place, tells you when one waits for you, and shows what Claude can use. It comes in two parts. Each works alone; together they give the full experience.

| Part | What it adds | Where it comes from |
|---|---|---|
| **Claude Code plugin** `herd@awesome-claude` | The hooks that report each session, the `/herd` pane and status line, `/herd:monitor` and `/herd:context` | This repository, used as a plugin marketplace |
| **VS Code extension** `BnayaEshet.herd` | The Agents and Context tabs in VS Code | The [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=BnayaEshet.herd) |

Herd is not made by Anthropic, and it is not in Anthropic's plugin directory. You install the plugin straight from this repository.

## Before you start

- **Claude Code**, in the terminal, Claude Desktop, or the VS Code extension.
- **Node.js on your PATH.** The plugin's hooks and the local Herd service run with `node`. Check with `node --version`.
- **VS Code**, only for the extension.
- **macOS or Linux.** Windows is not supported yet.

## 1. Install the Claude Code plugin

In a terminal:

```sh
claude plugin marketplace add bnayae/awesome-claude
claude plugin install herd@awesome-claude
```

Or inside a Claude Code session:

```text
/plugin marketplace add bnayae/awesome-claude
/plugin install herd@awesome-claude
```

The first command adds this repository as a plugin marketplace named `awesome-claude`. The second installs the `herd` plugin from it for your user, so it works in every project.

### In Claude Desktop

Claude Desktop local sessions read the same settings as the terminal. If you already ran the two commands above, Herd is installed for Desktop too: check **+** next to the prompt box, then **Plugins > Manage plugins**.

To install from Desktop instead:

1. In a terminal, add the marketplace:

   ```sh
   claude plugin marketplace add bnayae/awesome-claude
   ```

2. In Desktop, open the **Code** tab and start a local session.
3. Select **+** next to the prompt box, then **Add plugins** (or **Plugins > Browse plugins**).
4. Pick `herd`, choose the **user** scope, and install.

The plugin works in local sessions only. Cloud sessions do not get user-scope plugins, and Cowork takes its plugins from your claude.ai account, not from this install.

Then load it:

- Sessions that are already running need `/reload-plugins`, or a restart.
- Claude Desktop needs a restart.

**Check it works:** `claude plugin list` shows `herd@awesome-claude` as enabled. In a session, type `/herd` to open the pane.

The install may say that one option is not set yet. That option is **Agent pane**, and it is on by default, so you can ignore the message.

## 2. Install the VS Code extension

Pick one:

- Open the [Marketplace page](https://marketplace.visualstudio.com/items?itemName=BnayaEshet.herd) and select **Install**.
- In VS Code, open the Extensions view and search for `BnayaEshet.herd`.
- In a terminal: `code --install-extension BnayaEshet.herd`

If the plugin is missing, the extension says so. **Herd: Check setup** shows the commands above with an **Install** button. Nothing installs until you click.

## Share it with your team

To have Claude Code offer Herd to everyone who opens a project, add this to the project's `.claude/settings.json` and commit it:

```json
{
  "extraKnownMarketplaces": {
    "awesome-claude": {
      "source": { "source": "github", "repo": "bnayae/awesome-claude" }
    }
  },
  "enabledPlugins": {
    "herd@awesome-claude": true
  }
}
```

When teammates trust the project folder, Claude Code asks them to install the marketplace and the plugin.

## Options

- **Turn the pane off:** set **Agent pane** to off with `/plugin configure herd@awesome-claude`, or set `pluginConfigs.herd.pane` to `false` in your settings. The hooks keep reporting; `/herd` and the pane go away.
- **Turn Herd's model calls off:** set `HERD_SUMMARY=off` in the environment of the Herd service. Herd then sends no text to Anthropic's models: no prompt summary (Haiku), no turn-end check (Haiku) and no automation check (Sonnet). The page and the sidebar show the first lines of your prompt, a turn that ends with a question does not show as Needs you, no next step is offered, and no rule answers. Set `HERD_AUTO=off` to stop only the automation check. Then no rule answers, and the other two go on. See [What Herd runs and sends](#what-herd-runs-and-sends).
- **VS Code settings** are listed in the [extension README](../extensions/herd/README.md#settings).

## Update

```sh
claude plugin marketplace update awesome-claude
claude plugin update herd@awesome-claude
```

Then `/reload-plugins` or restart. VS Code updates the extension by itself. A newer plugin or extension replaces an older running Herd service by itself. An older plugin leaves a newer service in place. One exception: a session that still runs plugin 1.9.1 or older can replace it on a busy computer, so restart open sessions after an update.

Update the plugin and the extension together. An open session also needs a restart before you can answer it from its Herd page. Until then, the page offers to copy your answer.

## Uninstall

```sh
claude plugin uninstall herd@awesome-claude
claude plugin marketplace remove awesome-claude
code --uninstall-extension BnayaEshet.herd
```

Herd keeps its local state in `~/.claude-herd/`: sessions, stats and history. Delete that folder to remove it too.

## Troubleshooting

| You see | Do this |
|---|---|
| The `/herd` pane says the service cannot start | Make sure `node` is on the PATH that Claude Code sees. Claude Desktop does not read your shell profile, so start it from a terminal or add Node to the system PATH. |
| The card on the Herd page says **Copy the answer**, not **Send** | Herd does not run inside that session, or the session started with an older plugin. Restart the session. In `claude -p`, copying is the only way. |
| `/herd` is not a command | Run `/reload-plugins`, or restart Claude Code. Check that `claude plugin list` shows the plugin as enabled. |
| A session is missing from Herd | Sessions that started before the plugin was installed report after `/reload-plugins`. Without the plugin, the VS Code extension still sees running sessions through `claude agents`, with less detail. |
| `claude plugin install` cannot find `herd` | Run `claude plugin marketplace update awesome-claude`, then install again. |

## What Herd runs and sends

The plugin runs hooks and a small local service. The service listens on loopback only (`127.0.0.1` and `::1`) and serves each session's Herd page there. Everything stays on this machine except four things: a claude.ai page, which Claude publishes only when you ask for it in the chat, the prompt summary, the turn-end check, and the automation check. The last three are on by default and go to Anthropic through `claude -p`: the first two to the Haiku model, the automation check to the Sonnet model. For the prompt summary, when a main-session prompt is longer than its first lines show, the service sends it (up to 4000 characters). For the turn-end check, at each turn end of a main session, the service sends the end of the session's last chat message (up to 4000 characters) and up to 30 task titles of its task list, with their states, to see if Claude waits for you or if a stage ended with work left. An answer that you send from the Herd page is a prompt, so a long one also goes to the prompt summary. The automation check runs only in a session with automation rules: at each turn end of a main session, also when Claude asks nothing, and at each question dialog, plan approval, and choice or approval on the Herd page. The service then sends the end of Claude's last message, up to 4,000 characters of what Claude wrote before it in the same turn, the question with its options or plan, and the `id`, `action`, `when` and `how` of the rules in scope, to see if a rule may answer. In such a session, the automation check runs first. The turn-end check runs after it, when no rule answered. Set `HERD_SUMMARY=off` to stop all three, or `HERD_AUTO=off` to stop only the automation check. A short note at the start of each session tells Claude how to ask you a question and how to report its task list on its Herd page. It does not hold the page URL. Herd treats Claude on this machine as trusted: a script Claude runs could read the service token. With it, the script could also send Claude a prompt as you, while a question or a next step waits on the Herd page. The details are in the [plugin README](../claude-plugins/herd/README.md#what-runs-and-what-is-sent).

Questions and bugs: [open an issue](https://github.com/bnayae/awesome-claude/issues).
