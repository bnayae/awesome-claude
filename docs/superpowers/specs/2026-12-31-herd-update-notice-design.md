# Herd: a notice when a new version is out

Date: 2026-12-31. Status: approved by the owner on 31 December 2026, on the Herd page. Size: a small project.

## Why

The owner, on 31 December 2026: each time there is a new version, it should be easy for people to know and to get it. All
Herd views should say so, with the right command, and with a button or a link where one can do the work. This holds for the
Claude plugin and for the VS Code extension.

Today Herd does not know that a new version is out. The VS Code sidebar only compares the plugin with the version that the
extension itself was built with. Claude Code does not update plugins of a marketplace like ours by itself, unless the user turns
that on. So a person can stay on an old plugin and never hear of it.

## Goals

1. Each Herd view shows when a newer plugin or extension is out, with both version numbers.
2. One press updates the plugin. The commands are there to copy too.
3. One press opens the extension's page, where VS Code has the **Update** button.
4. The notice tells how to turn on auto-update.
5. The check can be turned off, and it sends nothing about the user.

## Non-goals

- An update with no press.
- Updates of other plugins or extensions.
- A download of the VSIX file by Herd.
- A change log inside Herd. A link opens it.

## Anti-goals

- A notice for a version that the person cannot get yet.
- A notice that comes back after it was closed, for the same version.
- A press that runs anything but the two fixed commands.

## Approaches

| Approach | Trade-off | Picked |
| :- | :- | :- |
| **1. A button that updates, and commands to copy** | One press for most people. Herd runs a command that changes an installed program. | Yes, by the owner |
| 2. Commands to copy only | Herd runs nothing. More work for each person. | No |
| 3. Only explain auto-update | Least to build. Nobody learns that a version is out. | No |

## What the person sees

```text
Herd 1.11.0 is available                         What's new ↗   ✕
Claude plugin      1.10.0   [Update]   [Copy commands]
VS Code extension  1.10.0   [Open in VS Code]
Get plugin updates by itself: /plugin, Marketplaces, awesome-claude, turn on auto-update.
```

Only the part that is behind has a row. When the two new versions differ, each row shows its own.

| View | What it shows |
| :- | :- |
| Herd page | The notice, under the title. Quiet colors: it never looks like a question that waits |
| VS Code sidebar | The same notice, above the sessions |
| `/herd` pane (terminal, Desktop, VS Code chat) | The same rows and buttons, as the pane draws them |
| `/herd:auto` pane and the status line | One short mark: `↑ 1.11.0` |

**Update.** The button shows `Updating…` and cannot be pressed twice. Then one of these:

- `Updated to 1.11.0. Type /reload-plugins in each open session. Restart Claude Desktop.`
- `The update did not work. Run the commands in a terminal.` The commands stay on the screen.

**Copy commands** copies:

```sh
claude plugin marketplace update awesome-claude
claude plugin update herd@awesome-claude
```

**The extension's row** opens the extension's page in VS Code (`vscode:extension/BnayaEshet.herd`). Next to it,
**Marketplace ↗** opens the web page, for a computer where the first link does nothing. VS Code normally updates extensions by
itself, so this row mostly helps when that is turned off.

**✕** hides the notice in every view, for that version. A newer version shows again.

## How Herd knows

The local service checks once a day, and when it starts if the last check is older than a day. It reads two public files, each
from the place where the update itself comes from:

| Part | Source |
| :- | :- |
| Plugin | `plugin.json` on the `main` branch of our GitHub repository. `claude plugin update` installs from there |
| Extension | The manifest of the latest version on the VS Code Marketplace |

Both answered without a login on 31 December 2026, with 1.10.0. The GitHub release is not used: it comes out before the
extension is approved for the Marketplace, so the notice would be too early.

- The installed plugin version comes from `claude plugin list --json`, which the service already reads.
- The extension tells the service its own version when it connects. With no open VS Code, there is no row for it.
- An answer counts only when it is a plain `x.y.z` version, at most 64 KB, within 10 seconds. A failure shows nothing and is
  tried again the next day.
- The last result and the closed version are kept in the Herd folder.

## The update

- The service runs the two commands, in this order, with fixed arguments. A view sends only "update", with no text of its own.
- One run at a time, also when two views press. At most 2 minutes for each command.
- After it, the service reads the installed version again. Only that decides between "Updated" and "did not work".
- **Only a plugin that is installed for the user** gets the button. For a project or local install the right folder is not known, so
  the notice shows the commands only.
- A plugin that is missing or turned off keeps today's setup card and gets no notice.
- In the sidebar, today's setup card keeps its own **Update** for a plugin that is too old for the extension. Then the notice has no
  plugin row there, so that one thing has one button.

## Privacy and safety

- **New network calls:** two plain downloads a day, to GitHub and to the VS Code Marketplace. They carry no name, no id, no
  project and no version. The two hosts see the IP address, as with any download. The docs say today that everything stays on
  this machine except four things. This becomes the fifth.
- `HERD_UPDATE_CHECK=off` in the environment of the service stops the check and the notice. Claude Code's own
  `DISABLE_UPDATES`, `DISABLE_AUTOUPDATER` and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` do the same.
- **New power of the page:** who holds the address of a Herd page can start this update. It can only bring the version that our own
  repository offers.
- Version text from the network is checked first and drawn as text.

## Tests

- Version sources: a good answer, a bad version, a big file, a slow server, no network, turned off.
- One day between checks, also after a restart. ✕ survives a restart and ends with a newer version.
- Update: success, a failed first command, a failed second one, no new version after it, two presses at once.
- Each view: plugin only, extension only, both, none, a project install, narrow width, light and dark.
- Real run, with a temporary Claude home: an older plugin installed from the real marketplace, one press, the new version in
  `claude plugin list`.

## Order and docs

- It is built after the rule form, on its own branch. The first version with this notice can only tell about versions after it.
- Docs: `docs/install.md` (Update, auto-update, what is sent), both README files, `CHANGELOG.md`.

## Left to the builder

The names of messages and files.
