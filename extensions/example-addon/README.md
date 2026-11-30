# Fleet example add-on

A template for extensions that add features to Fleet through its public API. It adds:

- an opener, **Open in Finder / Explorer**, in each expanded ribbon;
- an action, **Copy session id**, for every session.

Start a new add-on by copying this folder. Keep `extensionDependencies` on `fleet-placeholder.claude-fleet`, check `api.version`, and push every `register(...)` result to `context.subscriptions`. The types are in [`packages/api`](https://github.com/bnayae/claude-for-vs-code/tree/main/packages/api). The guide is in [CONTRIBUTING.md](https://github.com/bnayae/claude-for-vs-code/blob/main/CONTRIBUTING.md).
