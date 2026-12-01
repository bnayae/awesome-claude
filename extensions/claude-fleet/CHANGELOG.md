# Changelog

## 0.1.0 (pre-release)

- First Marketplace pre-release, as `BnayaEshet.claude-fleet` ("Fleet for Claude Code").
- `fleet.marketplaceSource` now defaults to `bnayae/awesome-claude`.

- History survives a restart of the Fleet service.
- "Open in new window" for sessions in other folders.

- Badge card: click the footer badge for today's stats and "Copy badge as Markdown".
- Setting `fleet.streak` (`calendar` or `workdays`).
- Public API version 1 for add-ons: openers, actions, avatars, badge stats, agent sources. Open chat, Stop, and avatars now use it.

- The agent view: every Claude Code agent in one editor tab, with a needs-you strip, ribbons you can expand and pin, four orders, a filter, a footer badge, and history.
- Status bar: `✻ N running`, and `? N needs you` when an agent waits.
- Keys `j k Enter p a d o s g / Esc` in the view, each also a command.
- Open chat: the official chat for sessions in this window's folders, a terminal running `claude --resume` for others.
- Setup chip and card in the view. "Fleet: Check setup" opens the card.
- Settings `fleet.quietAfterSeconds` and `fleet.experimental.answerFromView` (off).
- A "Get started" walkthrough.

- Starts the local Fleet service and keeps a connection to it.
- "Fleet: Show service state" lists the agents the service sees.
- "Fleet: Check setup" shows which parts are ready and installs the Claude plugin after your click.
- Initial scaffold.
