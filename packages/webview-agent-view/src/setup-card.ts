import { html, nothing, type TemplateResult } from 'lit';
import type { PartState, SetupState } from './messages.js';

const PARTS = ['extension', 'reporter', 'mod'] as const;
type Part = (typeof PARTS)[number];

/** How far from ready a part is. `unknown` counts as ready: Herd does not nag when it cannot tell. */
const DISTANCE: Readonly<Record<PartState, number>> = { ready: 0, unknown: 0, outdated: 1, disabled: 2, missing: 3 };

const ROWS: Readonly<Record<Part, { readonly title: string; readonly adds: string }>> = {
  extension: { title: 'VS Code extension', adds: 'Status bar, agent view, history, and background sessions.' },
  reporter: { title: 'Reporter plugin', adds: 'Every session live: needs you, current step, subagents, progress.' },
  mod: { title: 'Herd mod', adds: 'The agent view inside Claude itself: Desktop, the chat panel, the terminal.' },
};
const WORDS: Readonly<Record<PartState, string>> = { ready: 'ready', missing: 'not installed', disabled: 'installed, turned off', outdated: 'needs an update', unknown: 'unknown' };

export function readyCount(setup: SetupState): number {
  return PARTS.filter((p) => setup[p] === 'ready').length;
}

/** The chip and line show unless hidden at a setup that is the same or worse than now (spec 5.5 step 7). */
export function setupVisible(current: SetupState, hiddenAt: SetupState | null): boolean {
  if (hiddenAt === null) return true;
  return PARTS.some((p) => DISTANCE[current[p]] > DISTANCE[hiddenAt[p]]) || (current.legacy && !hiddenAt.legacy);
}

export function chipLabel(setup: SetupState): string {
  const n = readyCount(setup);
  // Not ready while the old plugin is installed: the card's last step is removing it.
  if (n === 3) return setup.legacy ? '◕ remove old plugin' : '✓ ready';
  return `${n <= 1 ? '◐' : '◕'} ${String(n)}/3 ready`;
}

export function setupCard(setup: SetupState, commands: readonly string[], legacyCommands: readonly string[], install: () => void, removeLegacy: () => void, close: () => void): TemplateResult {
  return html`<div class="card">
    <div class="card-h"><b>Herd setup</b><span class="sp"></span><button class="ib" title="Close" @click=${close}>✕</button></div>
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
    ${setup.legacy
      ? html`<div class="part" data-legacy>
          <span class="ps">○</span>
          <div class="pt">
            <div><b>Remove the old Fleet plugin</b></div>
            <div class="dim">It is still installed next to Herd. Removing it runs, in a terminal:</div>
            <pre class="cmds">${legacyCommands.join('\n')}</pre>
          </div>
          <button class="btn pri" data-act="setup-remove-legacy" @click=${removeLegacy}>Remove</button>
        </div>`
      : nothing}
    <div class="dim">The reporter and the mod ship in one Claude plugin. Install runs, in a terminal:</div>
    <pre class="cmds">${commands.join('\n')}</pre>
    <div class="dim">Sessions that already run need <code>/reload-plugins</code> or a restart. Claude Desktop needs a restart.</div>
  </div>`;
}
