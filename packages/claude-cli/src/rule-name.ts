const RULE_NAME_CHARS = /^[^() *]+$/;

/**
 * True when `name` can sit inside `Skill(...)` as an exact rule: not empty, with no `(`, `)`, space or `*`.
 * Pure, so the webview side may import it through `@herd/claude-cli/rule-name` without pulling in node code.
 */
export function isExactRuleName(name: string): boolean {
  return RULE_NAME_CHARS.test(name);
}
