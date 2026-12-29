import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { DOCS_WORDS, HERD_DOCS, isDocsSection, type DocsSection } from './docs-links.js';

const BASE = 'https://github.com/bnayae/awesome-claude/blob/main/';
const EXTENSION = 'extensions/herd/README.md';
const PLUGIN = 'claude-plugins/herd/README.md';
const HEADINGS: Readonly<Record<DocsSection, readonly [file: string, heading: string]>> = {
  agents: [EXTENSION, 'Agents'],
  context: [EXTENSION, 'Context'],
  page: [PLUGIN, 'Watch one job in detail: the monitor skill'],
  pane: [PLUGIN, 'The Herd pane inside Claude'],
  rules: [PLUGIN, 'Automation rules: answer a question by itself'],
};

/** The headings of a README, without the `#` lines inside its code blocks. */
function headings(file: string): string[] {
  const text = readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8').replace(/^```[\s\S]*?^```/gm, '');
  return [...text.matchAll(/^#{1,6} +(.+?) *$/gm)].map((m) => m[1] ?? '');
}

/** The anchor that GitHub gives to a heading. */
const anchor = (heading: string): string => heading.toLowerCase().replace(/[^\p{L}\p{N}_ -]/gu, '').replaceAll(' ', '-');

describe('the Docs links', () => {
  test.each(Object.entries(HEADINGS))('%s opens a heading that its README has', (section, [file, heading]) => {
    if (!isDocsSection(section)) throw new Error(`no section ${section}`);
    expect(HERD_DOCS[section]).toBe(`${BASE}${file}#${anchor(heading)}`);
    // A second heading with the same anchor would get a number, and the link could open the wrong one.
    expect(headings(file).filter((h) => anchor(h) === anchor(heading))).toEqual([heading]);
  });

  test('every link is in the table above', () => {
    expect(Object.keys(HERD_DOCS).sort()).toEqual(Object.keys(HEADINGS).sort());
  });

  test('the name holds the word that is on the screen, for a person who says it', () => {
    expect(DOCS_WORDS).toEqual({ label: 'Docs', name: 'Docs: Herd documentation' });
  });

  test('only the name of a section is a section', () => {
    for (const other of ['', 'nope', 'toString', '__proto__', HERD_DOCS.agents]) expect(isDocsSection(other)).toBe(false);
  });
});
