# Herd: the `/herd:auto` pane (automation rules, phase 2)

Date: 2026-12-27. Status: approved by the owner on 2026-12-27 (answer on the Herd page). Size: a project.

Depends on: `2026-12-23-herd-auto-continue-design.md` (phase 1, merged). That document holds the rule format
(section 1), the trust model (1b) and the hard limits (5). This design changes none of them.

## Intent

The owner runs a spec-driven flow and wants to spend their attention on the spec. Automation rules let later
gates, such as the plan, pass by themselves. In phase 1 the owner edits those rules as JSON by hand. Phase 2
gives them a pane with a plain form, so they can see, add, change and delete rules on demand.

## Goals

1. `/herd:auto` opens a pane that lists the rules of the user, project and local files, grouped by scope.
2. The owner can add, edit, delete, enable, disable and move a rule between scopes, without opening a file.
3. The pane shows which rules apply now, and why another one does not (off, overridden, not trusted).
4. The owner can trust a project or local file from the pane, after seeing its rules.
5. The pane shows the last 10 auto-approvals from the log.
6. The write route is ready for phase 3: it takes a list of changes, and applies all of them or none.

## Non-goals

- A form in the VS Code sidebar (the owner's decision). The pane still draws in the VS Code chat panel.
- The Haiku editing agent (phase 3) and the `pick` action (phase 4).
- Rules of a project other than the session's own.
- Editing `.gitignore`.
- Any change to the judge, the `Stop` hook or the hard limits.

## Anti-goals

- A rule that the owner did not see becomes active because they saved another rule.
- A save that loses data: unknown fields, records Herd cannot read, or an edit made elsewhere in the meantime.
- Two copies of the rule checks, one in the pane and one in the service.

## What was found

- The service can read and trust rule files (`auto-rules-store.ts`, `auto-trust-store.ts`). Nothing writes them.
- The mod talks to the service over HTTP with the token from the 0600 service file
  (`claude-plugins/herd/hooks/connection.ts`). It checks who the service is with a signed challenge (`verify`).
- `Input` and `Select` are in the element tables of `terminal`, `desktop`, `vscode` and `mobile`. A mobile app
  that does not support them gets an empty box, and the mod cannot tell.
- `$.command.register` takes only letters, digits, `_` and `-`. It cannot register `herd:auto`. A markdown file
  `commands/auto.md` gives that name, and a `command.run` hook can answer it. Not proven yet: see "First step".
- With `HERD_AUTO=off` or `HERD_SUMMARY=off`, `main.ts` makes no trust store and no rule reader.
- `parseAutoRuleFile` drops records it cannot read and collapses duplicate ids. So a write must start from the raw
  JSON, never from the parsed rules.
- The reader caches a file by time and size.

## Approaches

| Approach | Trade-off | Picked |
| --- | --- | --- |
| **1. One change route.** Takes a list of changes, checks them all, then writes each file once. | Phase 3 sends its confirmed proposal through the same route and the same checks. The request shape is a little larger. | Yes (the owner) |
| **2. One route per action.** Add, edit, delete, enable. | Simple calls. A proposal with several changes can stop halfway. | No |
| **3. The pane writes the files.** | No route. The checks and the trust record then live in two places. | No |

## Decisions by the owner (2026-12-27)

- The form is built in the Claude pane only.
- **Trust on save.** A save keeps a file trusted when it was trusted, or did not exist. The pane shows the rules of
  an untrusted file, and the owner must trust it before they can edit it.
- One change route with a list of changes.

## Design

### 1. Opening the pane

`commands/auto.md` gives the command its name and description, with `disable-model-invocation: true`. A
`command.run` hook on `herd:auto` opens the pane (id `herd-auto`, title `Automation rules`) and returns one
line of text. No model turn runs. If the mod is not loaded, the markdown file's own text tells the owner where the
rule files are. The plugin option `pane` turns this pane off too.

### 2. What the owner sees

```text
AUTOMATION RULES   awesome-claude          [Refresh] [+ Add rule]

User · all projects
  ● plan-gate     Claude asks me to approve the plan…
    [Turn off] [Edit] [Delete]
Project · shared through git               ⚠ not trusted
  ○ spec-to-plan  Going from the spec to the plan
    [Trust this file]
Local · only you, this project
  No rules.

Recent auto-approvals
  14:02  plan-gate (user)  awesome-claude
```

- Each rule shows its id, `when`, `note`, and one status: `on`, `off`, `overridden by <scope>` or `not trusted`.
  `turned off by <scope>` is shown when the narrower record is a disable entry.
- An untrusted file shows all its readable rules and a **Trust this file** button. It has no Edit, Delete or
  Turn off.
- **Add** and **Edit** replace the list with a form: scope (`Select`), id, when, note, on/off, **Save**,
  **Cancel**. The form does not show the action, as `approve` is the only one.
- The project scope says that the file is shared through git.
- Changing the scope of a rule moves it to the other file.
- **Delete** asks once more, in place, and names the rule and its scope.
- When a change would also turn on another rule, the pane names that rule and its text, and asks before it saves.
  The same question comes when a new id or scope turns on the changed rule itself, because the old one was overridden.
  It then shows the new id and scope, and the text the rule will have.
- An off entry with no `when` shows `no text`. Turning it on opens the form.
- A scope whose file is bad JSON shows the error and its path, and takes no change.
- A line says how many records Herd cannot read. They stay in the file.
- A warning shows when the local file is not ignored by git.
- When the engine is off, a line on top says so and names the switches. Rules can still be edited.
- Every error is shown in the pane, next to the form. The typed text stays.

The pane loads its data when it opens, after each action, and on **Refresh**. It does not poll the files. Rule
text and paths are drawn with `Text`, never `Markdown`.

### 3. Service routes

All three are `POST`, need the service token, and take an absolute `cwd`. The service finds the root from it, as
the judge does. Types and parsers live in `packages/model`.

**`/auto-rules/list`** `{ cwd }` answers:

```ts
interface AutoRulesView {
  readonly root: string;
  readonly engineOn: boolean;
  readonly files: readonly AutoFileView[];      // user, project, local
  readonly recent: readonly AutoLogView[];      // newest first, at most 10, all projects
}
interface AutoLogView { readonly at: number; readonly ruleId: string; readonly scope: AutoScope; readonly root: string }
interface AutoFileView {
  readonly scope: AutoScope;
  readonly path: string;
  readonly state: 'missing' | 'ok' | 'bad';     // bad: not readable, not JSON, or an unknown version
  readonly hash: string | null;                 // null when missing or not readable
  readonly trusted: boolean;                    // always true for user, and for a missing file
  readonly gitIgnored?: boolean;                // local only, and only inside git
  readonly rules: readonly AutoRuleView[];
  readonly unreadable: number;
}
interface AutoRuleView extends AutoRule {
  readonly status: 'on' | 'off' | 'untrusted' | 'overridden' | 'turned-off';
  readonly by?: AutoScope;                      // for overridden and turned-off
  readonly complete: boolean;                   // false: an off entry that cannot be turned on as it is
}
```

The status follows phase 1's merge exactly: an untrusted file's enabled rules override nothing, and its disable
entries still apply. The merge and the status come from one function, so they cannot disagree.

**`/auto-rules/change`** `{ cwd, root, expected, changes, accept? }`:

```ts
type AutoRuleChange =
  | { kind: 'add'; scope: AutoScope; rule: { id: string; when: string; enabled: boolean; note?: string } }
  | { kind: 'edit'; scope: AutoScope; id: string; set: RulePatch }
  | { kind: 'delete'; scope: AutoScope; id: string }
  | { kind: 'move'; scope: AutoScope; id: string; to: AutoScope; set?: RulePatch };
interface RulePatch { id?: string; when?: string; enabled?: boolean; note?: string | null } // null removes the note
```

`root` is the root of the list the caller was shown. The session can move to another project while the pane is open, and
two projects without a rule file have equal hashes, so `expected` alone cannot tell them apart.

`expected` holds, for each file the changes touch and for each file of a rule in `accept`, the hash the caller was shown
(`null` for a missing file). So an accepted rule turns on only with the text that the owner saw. At most 50 changes in
one call.

The service does these steps in order, with no wait between them:

1. Read the current bytes of each touched file, never the cache.
2. Refuse when the root of `cwd` is not `root` or a hash differs from `expected` (`stale`), when a project or local file exists and is not trusted
   (`untrusted`), or when a file is bad (`bad-file`).
3. Apply all changes to the raw JSON in memory, in the order sent. Check each result. One failure refuses the whole call.
4. Compare the active rules before and after. When a rule that no change names becomes active, refuse with
   `activates` and the list of those rules (scope and id), unless `accept` names each of them.
   Example: deleting a local "off" entry turns the project rule with the same id back on.
   A change names only the one rule it writes: an added rule, or an edited or moved rule that the change turns on or that
   was active before. So an edit of a note does not hide that another change in the call turns that rule on.
   The changes are followed in order: a rule that takes over the id of a deleted or renamed rule is another rule.
5. Write a temporary file for each touched file.
6. Save the trust of the new hashes of all touched project and local files, in one write of the trust record. When that
   fails, delete the temporary files and refuse (`trust-not-saved`). No rule file has changed.
7. Rename each temporary file into place.
8. Drop the cached reads, and send the session pages again.

Trust is saved before the rename on purpose. The other order could leave the new file untrusted, and then a broader
rule with the same id would take over. This needs a new trust store method, because today's `trust()` accepts only the
hash of the bytes on disk. Only the change route may call it, and only for a file that step 2 found trusted or missing.
`trust()` itself does not change.

Known limit: when the service dies between steps 6 and 7, the old file stays and is not trusted. Its rules are off
until the owner trusts it again, and a broader rule with the same id applies meanwhile. The pane and the session page
show the file as not trusted.

When a rename in step 7 fails, the service puts back the old bytes of the files it already replaced (or removes a file
that did not exist) and the old trust record, and answers `write-failed`. Only when that also fails does it answer
`partial-write`, with the paths, so the owner can look. The old trust then goes back only for the files that have their
old bytes. A file that kept its new bytes keeps the trust of those bytes: without it, a broader rule could turn on.
`paths` is empty when all files have their old bytes and only the trust record could not be put back.

Rules for step 3:

- An id is unique in its file, without case. `add`, `move` and a changed id refuse an id in use (`duplicate-id`).
  An unknown id is `not-found`.
- `when` is trimmed. It may be empty only while the rule is off. All text passes phase 1's checks: length, id pattern and hidden characters.
- A record keeps its unknown fields, also on a move. Other records and unknown top-level fields do not change.
- When a file has several records with one id, an edit or a move keeps the one that phase 1 would use, and drops
  the others. A delete drops them all. So an old duplicate cannot come back to life.
- **Off entries.** Phase 1 reads any record with a valid id and `enabled` not `true` as an off entry, even with other
  fields missing or broken. Such an entry can be edited, moved or deleted. Fields that no change names stay as they
  are. It can be turned on only when the whole record is then valid (`incomplete-rule`).
  Phase 1 reads the text of a broken off entry as empty, so the pane shows `no text` while the file can hold one. Such
  an entry can be turned on only by a change that also sets `when` (`incomplete-rule`), and its `complete` is false. So
  no rule turns on with a text that the owner did not see.
- **Unreadable records.** One with a valid id counts for uniqueness, so `add` refuses its id. When a readable rule
  has the same id as an unreadable record in its file, an edit, move or delete is refused (`unreadable-twin`). The
  owner fixes that file by hand. So nothing is lost, and nothing comes back in a later version.
- The service sets `createdAt` on add and `updatedAt` on every change. New records get `action: 'approve'`.
- The new file must parse with `parseAutoRuleFile`. Each changed rule must read back with the id, the on/off value and
  the fields that the change set.

`accept` is a list of `RuleRef`. The answer always carries a fresh list:

```ts
interface RuleRef { readonly scope: AutoScope; readonly id: string }
type AutoChangeAnswer =
  | { readonly ok: true; readonly view: AutoRulesView }
  | {
      readonly ok: false;
      readonly code: string;                        // one of the codes named in this document
      readonly message: string;
      readonly view: AutoRulesView;
      readonly change?: number;                     // index of the change that failed
      readonly activates?: readonly RuleRef[];      // with `activates`
      readonly paths?: readonly string[];           // with `partial-write`
    };
```

**`/auto-rules/trust`** `{ cwd, root, scope, hash }` trusts a project or local file when the root of `cwd` is `root` and
the file's current hash equals `hash`. Otherwise it refuses (`stale`). It
answers like the change route.

### 4. Writing a file

- JSON with 2-space indent and a final newline. Written to a new, randomly named file in the same folder, then
  renamed. Missing folders are created.
- An existing file keeps its mode. A new project file is `0644`. A new user or local file is `0600`.
- **User file:** when it is a symbolic link (common with dotfile managers), the service writes to its target.
- **Project and local files:** the service refuses (`unsafe-path`) when the file is a symbolic link, or when the real
  path of `.claude` is outside the real path of the root. A cloned repo must not make Herd write elsewhere.
- **One file in two scopes:** when any two of the three rule files are the same real file, the service refuses every
  change (`unsafe-path`), also for the third scope. A write for one scope would change the other with no check. Listing
  still works.
- Known limit: another program can write between the hash check and the rename. The gap is a few milliseconds.
- Known limit: a save writes the whole JSON again, so bytes that are not valid UTF-8 and numbers too big for a JSON
  parser do not stay exactly as they were in unknown fields.

**Limits for reading.** The rule reader and these routes read a rule file only when it is a regular file, of at most
256 KB and 500 records. Anything else counts as a bad file, and a save that would pass a limit is refused (`bad-file`).
A repo's file must not be able to block the service.

**The root.** Herd walks up from the session's folder (its real path) to the nearest folder that has a `.git` entry, a
file or a folder. The git top level counts only when its real path is that folder. Otherwise the root is the session's
folder itself. A repo's git config can name another folder as its work tree, also one above the session's folder, and Herd
must not read or write rules there. Git runs with `core.fsmonitor` off and may use no network, as a repo's config can name
programs to start for both.

### 5. The engine switch

The trust store and the rule store always exist, so the list and change routes work when the engine is off.
The judge and the session page's Trust box keep today's behavior: with the engine off they get nothing.

### 6. The mod

- New files next to `pane.tsx`: the pane, and its calls to the service. `pane.tsx` does not change.
- Before each call the mod runs `verify`, as the poll loop does, so a stranger on the port gets no rule and
  shows none. The path sent is `$.session.cwd()`.
- A 404 means that an older service still runs. The pane says so and shows a **Restart Herd service** button. It uses
  `askToStop`, waits until that service is gone, starts the bundled one and lists again. When an older service came back
  first (the VS Code extension can start its own), the pane says what to update. Nothing restarts without that press.
- The form's draft lives in `$.state`, so a redraw or a refusal does not lose the typed text.
- While a save runs, Save does nothing.
- On `stale`, the pane takes the fresh list, keeps the draft, and asks the owner to check and save again.
- One tree serves every surface. It uses `Box`, `Text`, `Button`, `Input` and `Select`.

## Security

- No new way to turn on a repo's rules: every write needs trust first, and trust needs the hash the owner saw.
- Known limit, as in phase 1: an agent of the same OS user can read the token and call these routes. It can already
  write the user file directly. These routes do not widen that.
- Error messages and logs hold paths and codes, never rule text or file text.
- **For phase 4:** a trusted file may hold records Herd cannot read today, such as `action: 'pick'`. The trust covers
  them too. When phase 4 makes them readable, they must not become active without new trust.

## First step: two checks

Before other tasks:

1. **The command.** Does a `command.run` hook answer `/herd:auto` from `commands/auto.md`, with no model turn, in the
   terminal, Claude Desktop and the VS Code chat panel? The owner checks all three with a small test mod that the
   builder prepares. The model and service tasks do not wait for this; the pane tasks do. If it fails, the
   mod registers `/herd-auto`, and the owner is told.
2. **The loop cap in a real session.** Phase 1 tested it only with fake hook events. Run a real session with one
   matching rule and see it stop after 5 auto-approvals. The builder runs it, with live Haiku calls. A failure is a phase 1 bug and is fixed first.

## Tests (written first)

- **Model:** the status for each case (off, overridden, turned off, untrusted, an untrusted disable entry); the parsers
  of the three requests; each change kind on raw JSON; unknown fields and unreadable records kept; duplicate ids; id
  case; off entries with no text; unreadable twins; the before and after check; all-or-nothing with one bad change among good ones.
- **Service:** each refusal code; a trusted file stays trusted; a new file is trusted; an untrusted file is
  not written and its bytes do not change; a failed trust save changes no rule file; a failed second rename puts
  everything back; `activates` with and without `accept`; symbolic links in all three
  scopes; file modes; two saves with the same hash, where the second gets `stale`; routes work with the engine
  off; no token gives 401.
- **Mod:** the list on `terminal`, `desktop` and `vscode`; add, edit, move, delete with its question; trust; the
  draft survives a refusal; an older service; the service down; the engine off;
  the question before a save that turns on another rule; the restart button.

An independent security review covers the write routes before merge.

## Docs and release

- `claude-plugins/herd/README.md`: `/herd:auto`, what a save does to trust, and the warnings.
- `CHANGELOG.md`: an entry under "Unreleased". `Breaking: none`.
- No new data leaves the machine, so the privacy text does not change.
- Rebuild the generated files with `pnpm build`. No version change.
- Done means `pnpm check` and `pnpm check:mod` are green. `eslint .` also reads `.claude/worktrees`, so run it with
  no worktree there or with that folder ignored.

## Left to the builder

- Names of files and functions beyond those fixed here, and the exact words in the pane.
- How long text is cut or wrapped on each surface.
- Whether `--fake` serves sample rules.

## Calls made while writing

The owner did not decide these. Each can be changed.

- Add and Edit replace the list with a form, instead of opening inside it.
- Delete asks once more.
- The recent list covers all projects and shows 10 items.
- **Turn off** on a project rule edits the shared file. To turn it off for yourself only, add a local rule with the
  same id, off.
- The pane loads on demand and does not poll the files.
- The symbolic link rules in section 4.
- The question before a change that also turns on another rule.
- The restart button for an older service.
- Trust is saved before the file is replaced, and a failed write is put back.
