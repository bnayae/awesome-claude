# S15: Scope merge per entry

Date: 2026-11-30. Method: script `scripts/spikes/s15-scope-merge.ts` (`node scripts/spikes/s15-scope-merge.ts`).

## Question

Local settings hold `enabledPlugins: {"<id>": false}`. Does that turn off only that plugin (merge per entry), or does it replace the whole `enabledPlugins` object from lower scopes (whole-object override)?

## Method

1. Make a temp repository with `git init`.
2. Pick a plugin from `claude-plugins-official` that `claude plugin list --json` shows enabled at user scope, plus two more user-enabled ones.
3. Run `claude plugin list --json` in the temp folder (baseline).
4. Write `{"enabledPlugins": {"<picked>": false}}` to the temp repository's `.claude/settings.local.json`.
5. Run `claude plugin list --json` again in the temp folder.

The script writes only inside the temp folder and deletes it at the end. Real user files are only read.

## Result

Rows from `claude plugin list --json` (each id had one row, scope `user`, no `projectPath`):

| Plugin | Before | After local `false` for the first plugin |
|---|---|---|
| `claude-code-setup@claude-plugins-official` | `enabled: true` | `enabled: false` |
| `databricks@claude-plugins-official` | `enabled: true` | `enabled: true` |
| `explanatory-output-style@claude-plugins-official` | `enabled: true` | `enabled: true` |

`projectEnabled` stayed `false` for all three rows, before and after. The row stays at `scope: user`; the local override changes `enabled` only. So `enabled` is the effective state in the working folder, and `projectEnabled` does not show local overrides.

## Verdict

The merge is per entry. A local entry overrides only its own plugin id. Other user-enabled plugins keep their state. The catalog computes effective state per id, with local over project over user.

## Not tested

- Project scope (`<repo>/.claude/settings.json`) over user scope. Assumed to follow the same rule.
- `skillOverrides`: assumed per entry, same rule. Owner check: set a local `off` for one own skill, run `/skills` in that folder.
