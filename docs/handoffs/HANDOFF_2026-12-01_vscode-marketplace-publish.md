# Handoff: publish the VS Code extensions to the Marketplace

## Status (2026-12-01, later the same day): Part 1 and Part 2 are done, with these changes

The plan below is kept as written. These decisions replaced parts of it:

| Planned | Done instead |
|---|---|
| New publisher `bnaya-eshet` | The owner's existing publisher `BnayaEshet`. IDs: `BnayaEshet.claude-fleet`, `BnayaEshet.claude-context`. |
| Azure DevOps PAT stored as `VSCE_PAT` (steps 3-5) | Marketplace Trusted Publishing, no token. Policy `awesome-claude`: repo `bnayae/awesome-claude`, workflow `publish.yml`, environment `marketplace`. |
| Repository `bnayae/claude-for-vs-code` (private) | Renamed to `bnayae/awesome-claude` (public). |
| `.github/workflows/release.yml` | `.github/workflows/publish.yml`; the policy names that file. |
| Open VSX (step 6) | Not set up yet. |
| Screenshots (Part 2, step 6) | Still an owner check. |

The GitHub environment `marketplace` has the owner as required reviewer and accepts only `v*` tags. To release: tag `v<version>` on main, push the tag, approve the `marketplace` job. `scripts/release-check.ts` stops a tag that doesn't match both extension versions.

Date: 2026-12-01. Repository: `bnayae/claude-for-vs-code` (private, GitHub). Branch: `main` at `dd773f8` (M5 merged, CI green on ubuntu and macOS).

## Goal

Publish the two VS Code extensions under the owner's own publisher so anyone can install them from inside VS Code. The Claude desktop app comes later, as a separate step.

Why a handoff: the browser work needs Claude in Chrome (or the Claude desktop app's browser). That cannot be installed on the first machine, so the work continues from another account.

## Decisions already made (owner, 2026-12-01)

| Item | Value |
|---|---|
| Publisher ID | `bnaya-eshet` (permanent once created) |
| Publisher display name | Bnaya Eshet |
| Extension names | `claude-fleet` and `claude-context` (unchanged) |
| Full extension IDs | `bnaya-eshet.claude-fleet`, `bnaya-eshet.claude-context` |
| First release channel | Pre-release (`vsce publish --pre-release`) |
| `example-addon` | Not published (it is a template) |

## Rules to keep

- Tokens never go into chat, files, or commits. Store them only as GitHub secrets (`VSCE_PAT`, `OVSX_PAT`), entered by the owner with `gh secret set <NAME>`.
- The owner signs in, accepts agreements, and copies tokens. Claude fills forms and navigates.
- Commit or push only when the owner asks. Work on a branch, never directly on `main`.
- Never commit `.vscode/settings.json`.
- Never build a `vscode://anthropic.claude-code/open` link with `prompt=` (spike S5).
- Strict TypeScript: no `any`, no casts. Run `pnpm check` before claiming done.
- The owner's email is private: never put it in a request, file or commit.

## Part 1: browser setup (needs Claude in Chrome or the desktop app's browser)

| # | Step | Where | Who |
|---|---|---|---|
| 1 | Sign in with a Microsoft account | https://marketplace.visualstudio.com/manage | Owner |
| 2 | Create publisher: ID `bnaya-eshet`, name "Bnaya Eshet" | Same page, "Create publisher" | Claude fills, owner confirms |
| 3 | Create an Azure DevOps organization (the token comes from there) | https://dev.azure.com | Owner signs in, Claude fills the form |
| 4 | Create a Personal Access Token. Scope: **Marketplace → Manage**. Organization: **All accessible organizations**. Pick an expiry date. | dev.azure.com → User settings → Personal access tokens | Owner copies the token (it is shown once) |
| 5 | Store it: `gh secret set VSCE_PAT --repo bnayae/claude-for-vs-code`, then paste at the prompt | Terminal | Owner |
| 6 (optional) | Open VSX, for Cursor, VSCodium and Windsurf: sign in with GitHub, sign the Eclipse publisher agreement, create namespace `bnaya-eshet`, create a token, then `gh secret set OVSX_PAT` | https://open-vsx.org | Owner signs and copies, Claude navigates |

Check after Part 1: `gh secret list --repo bnayae/claude-for-vs-code` shows `VSCE_PAT` (and `OVSX_PAT` if step 6 was done). The publisher page shows `bnaya-eshet`.

## Part 2: repository changes (no browser)

Branch: `release/marketplace`.

1. **Manifests.** Files: `extensions/claude-fleet/package.json` and `extensions/claude-context/package.json`.
   - Set `"publisher": "bnaya-eshet"` and remove `"private": true`.
   - Set the final `displayName` and `description`.
   - Add a 128×128 PNG `icon`, plus `repository`, `keywords`, `categories` and `galleryBanner`.
   - Review `engines.vscode` (`^1.148.0` today). Lower it only if the APIs used allow it.
2. **ID references.** Replace `fleet-placeholder` with `bnaya-eshet` wherever it names these two extensions. Code and tests:
   - `extensions/claude-fleet/src/extension.ts`, `packages/api/src/index.ts`
   - `claude-plugins/fleet/hooks/vscode.ts` and `vscode.test.tsx`
   - `extensions/claude-fleet/test/*.test.ts`, `extensions/claude-context/test/catalog.test.ts`
   - `extensions/example-addon` (its `extensionDependencies` and its tests point at Fleet)
   - `CONTRIBUTING.md`
   Leave old plans, specs, proofs and spike docs as history. After editing the mod files, run `pnpm build`, because the generated `claude-plugins/fleet/hooks/lib/*.js` and `bin/fleet-service.cjs` are committed and CI checks they are fresh.
3. **Mod install chip.** The M4 security fix made the mod refuse to install the extension while its ID is the unclaimed placeholder. Once `bnaya-eshet.claude-fleet` is published, turn the chip on so it installs by ID. Find it in `claude-plugins/fleet/hooks/vscode.ts`. Add a test.
4. **Release workflow.** Add `.github/workflows/release.yml`, triggered on tags `v*`, with these steps:
   - `pnpm install`, then `pnpm check`, then `pnpm package`;
   - attach `dist/claude-fleet-*.vsix` and `dist/claude-context-*.vsix` to a GitHub Release;
   - `npx @vscode/vsce publish --pre-release --packagePath <vsix>` for each extension, with `VSCE_PAT`;
   - `npx ovsx publish <vsix> -p $OVSX_PAT` when that secret exists.
5. **Versions.** Bump both extensions to `0.1.0` and add CHANGELOG entries.
6. **Store page.** Add screenshots to both READMEs (an open owner check from M2). Image paths must be absolute URLs, or resolve through `repository`.
7. **Dry run.** `pnpm package` and `npx @vscode/vsce ls --packagePath <vsix>` for each extension. Check that nothing private is in the package.
8. Run `pnpm check`, open a PR, and let the owner merge it. Then tag `v0.1.0` to publish.

## Later (not part of this handoff)

- Claude desktop app: the plugin marketplace on GitHub, the desktop PATH check for `node` (spike S6 is untested there), and the `/fleet` owner checks from M4.
- M6 scope is not chosen yet. A candidate is the Context catalog as a mod pane inside Claude.

## How to resume in a new session

1. Clone or pull `bnayae/claude-for-vs-code`, then run `pnpm install`.
2. Confirm Claude in Chrome is connected.
3. Read this file and start at Part 1, step 1.
