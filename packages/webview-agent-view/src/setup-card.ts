import { html, nothing, type TemplateResult } from 'lit';
import type { PartState, SetupState } from './messages.js';

const PARTS = ['extension', 'reporter', 'mod'] as const;
type Part = (typeof PARTS)[number];

/** How far from ready a part is. `unknown` counts as ready: Fleet does not nag when it cannot tell. */
const DISTANCE: Readonly<Record<PartState, number>> = { ready: 0, unknown: 0, outdated: 1, disabled: 2, missing: 3 };

const ROWS: Readonly<Record<Part, { readonly title: string; readonly adds: string }>> = {
  extension: { title: 'VS Code extension', adds: 'Status bar, agent view, history, and background sessions.' },
  reporter: { title: 'Reporter plugin', adds: 'Every session live: needs you, current step, subagents, progress.' },
  mod: { title: 'Fleet mod', adds: 'The agent view inside Claude itself: Desktop, the chat panel, the terminal (from M4).' },
};
const WORDS: Readonly<Record<PartState, string>> = { ready: 'ready', missing: 'not installed', disabled: 'installed, turned off', outdated: 'needs an update', unknown: 'unknown' };

export function readyCount(setup: SetupState): number {
  return PARTS.filter((p) => setup[p] === 'ready').length;
}

/** The chip and line show unless hidden at a setup that is the same or worse than now (spec 5.5 step 7). */
export function setupVisible(current: SetupState, hiddenAt: SetupState | null): boolean {
  if (hiddenAt === null) return true;
  return PARTS.some((p) => DISTANCE[current[p]] > DISTANCE[hiddenAt[p]]);
}

export function chipLabel(setup: SetupState): string {
  const n = readyCount(setup);
  if (n === 3) return '✓ ready';
  return `${n <= 1 ? '◐' : '◕'} ${String(n)}/3 ready`;
}

export function setupCard(setup: SetupState, commands: readonly string[], install: () => void, close: () => void): TemplateResult {
  return html`<div class="card">
    <div class="card-h"><b>Fleet setup</b><span class="sp"></span><button class="ib" title="Close" @click=${close}>✕</button></div>
    ${PARTS.map((part) => {
      const state = setup[part];
      const installable = part !== 'extension' && state !== 'ready' && state !== 'unknown';
      return html`<div class="part" data-part=${part}>
        <span class="ps ${state === 'ready' ? 'ok' : ''}">${state === 'ready' ? '✓' : '○'}</span>
        <div class="pt">
          <div><b>${ROWS[part].title}</b> · ${WORDS[state]}</div>
          <div class="dim">${ROWS[part].adds}</div>
          ${part === 'extension' ? nothing : html`<div class="dim">User level: all Claude Code sessions on this machine.</div>`}
        </div>
        ${installable ? html`<button class="btn pri" data-act="setup-install" @click=${install}>${state === 'missing' ? 'Install' : state === 'disabled' ? 'Enable' : 'Update'}</button>` : nothing}
      </div>`;
    })}
    <div class="dim">The reporter and the mod ship in one Claude plugin. Install runs, in a terminal:</div>
    <pre class="cmds">${commands.join('\n')}</pre>
    <div class="dim">Sessions that already run need <code>/reload-plugins</code> or a restart. Claude Desktop needs a restart.</div>
  </div>`;
}
