const REPO = 'https://github.com/bnayae/awesome-claude/blob/main';
const EXTENSION = `${REPO}/extensions/herd/README.md`;
const PLUGIN = `${REPO}/claude-plugins/herd/README.md`;

/** The part of the guide that each panel opens. monitor.html has a copy of `page`. */
export const HERD_DOCS = {
  agents: `${EXTENSION}#agents`,
  context: `${EXTENSION}#context`,
  page: `${PLUGIN}#watch-one-job-in-detail-the-monitor-skill`,
  pane: `${PLUGIN}#the-herd-pane-inside-claude`,
  rules: `${PLUGIN}#automation-rules-answer-a-question-by-itself`,
} as const;

export type DocsSection = keyof typeof HERD_DOCS;

/** What the link shows, and its name for a screen reader and the tooltip. */
export const DOCS_WORDS = { label: 'Docs', name: 'Docs: Herd documentation' } as const;

export function isDocsSection(value: string): value is DocsSection {
  return Object.hasOwn(HERD_DOCS, value);
}
