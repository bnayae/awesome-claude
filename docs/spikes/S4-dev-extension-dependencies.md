# S4: Two dev extensions with `extensionDependencies` in one dev host

Date: 2026-11-26. VS Code 1.148, macOS.

## Question

Do two extensions loaded with two `--extensionDevelopmentPath` flags, where one declares `extensionDependencies` on the other, load together? Which activates first?

## Method

Throwaway add-on in `.dev/spikes/s4-addon` with `extensionDependencies: ["fleet-placeholder.claude-fleet"]`. Launched with the same isolation flags as `pnpm dev` (own user-data and extensions dirs) and both paths. Read the extension host log and the add-on's output channel.

## Result

```
_doActivateExtension fleet-placeholder.claude-fleet, activationEvent: 'onStartupFinished'   12:29:43.705
_doActivateExtension fleet-placeholder.s4-addon,     activationEvent: 'onStartupFinished'   12:29:43.729
S4 addon active. core found=true coreActive=true
```

The dependency resolves to the dev copy. No Marketplace lookup. The core activates before the add-on.

Reload after a rebuild: "Developer: Reload Window" reloads the whole extension host, so both reload together. Not separately measured.

## Decision

Spec 11 S4 "yes" branch. `pnpm dev` can load `example-addon` beside the core in M3 with no change to `scripts/dev.ts` beyond selecting both folders (it already loads every folder under `extensions/`). Extension tests for add-ons need `extensionDevelopmentPath: [core, addon]` and `skipExtensionDependencies: true`.
