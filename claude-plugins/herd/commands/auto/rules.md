---
description: Show the current automation rules and their sensitivity (Herd)
disable-model-invocation: true
---
The Herd mod answers this command and opens the automation rules pane. You read this text only when the mod did not run.

The automation rules are in three files:

- User, all projects: `~/.claude/herd/auto.json`
- Project, shared through git: `.claude/herd-auto.json`
- Local, only this user and this project: `.claude/herd-auto.local.json`

Do not open or change these files. Reply with one short line and nothing else: say that the automation rules pane needs the Herd mod with its `pane` option on, and name the three files.
