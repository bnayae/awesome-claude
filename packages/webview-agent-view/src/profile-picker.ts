import type { ChromeInfo, ChromeProfile } from '@herd/model';
import { html, nothing, type TemplateResult } from 'lit';

/** The claude.ai page link's text, in the sidebar and on the Herd page. */
export const PAGE_LINK_TEXT = 'Task page on claude.ai ↗';

/**
 * After an open, how long a second click sends nothing. Above the service's 5 s limit for starting Chrome,
 * so a cold start is not asked twice; the same as the sidebar host's wait for an answer.
 */
export const OPEN_WAIT_MS = 8_000;

/** The Chrome info when there is a choice to make (two or more profiles); with zero or one the link opens as before. */
export function profileChoice(chrome: ChromeInfo | undefined): ChromeInfo | undefined {
  return chrome !== undefined && chrome.profiles.length >= 2 ? chrome : undefined;
}

/** `<name> · <email>`, or the name alone when Chrome has no signed-in email for it. */
export function profileLabel(p: ChromeProfile): string {
  return p.email === undefined ? p.name : `${p.name} · ${p.email}`;
}

export function defaultProfile(chrome: ChromeInfo): ChromeProfile | undefined {
  return chrome.profiles.find((p) => p.dir === chrome.defaultProfile);
}

/** An open picker. `editing` is the ✎ picker: the default is selected and Clear default is offered. */
export interface PickerState {
  readonly selected: string | undefined;
  readonly remember: boolean;
  readonly editing: boolean;
}

/** `Remember my choice` starts checked. */
export function startPicker(chrome: ChromeInfo, editing: boolean): PickerState {
  return { selected: editing ? defaultProfile(chrome)?.dir : undefined, remember: true, editing };
}

/** What the open message carries from a picker: always a profile, and `remember` even when false. */
export function pickerChoice(state: PickerState): { readonly profile: string; readonly remember: boolean } | undefined {
  return state.selected === undefined ? undefined : { profile: state.selected, remember: state.remember };
}

/** The surface keeps the picker state and redraws; these change it. */
export interface PickerHandlers {
  readonly select: (dir: string) => void;
  readonly remember: (on: boolean) => void;
  readonly open: () => void;
  readonly clear: () => void;
  readonly close: () => void;
}

/** ` ✎ <profile name>` after the link, when a default is set. */
export function editButton(chrome: ChromeInfo, open: boolean, onClick: () => void): TemplateResult | typeof nothing {
  const d = defaultProfile(chrome);
  if (d === undefined) return nothing;
  return html` <button class="ppedit" title="Change the Chrome profile the page opens in" aria-expanded=${open ? 'true' : 'false'} @click=${onClick}>✎ ${d.name}</button>`;
}

/**
 * The inline picker under the link row: a radio group of profiles, `Remember my choice`, Open, and Clear
 * default in the ✎ picker. Enter on a profile or the checkbox opens; Escape closes. These two keys stop here,
 * so the view's own shortcuts do not run for them; other keys go on. `group` names the radio group and must be unique in the document.
 */
export function profilePicker(chrome: ChromeInfo, state: PickerState, group: string, on: PickerHandlers): TemplateResult {
  const title = `${group}-title`;
  const keydown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      on.close();
    } else if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
      e.preventDefault();
      e.stopPropagation();
      on.open();
    }
  };
  return html`<div class="ppick" role="group" aria-labelledby=${title} @keydown=${keydown}>
    <div class="pptitle" id=${title}>Open in which Chrome profile?</div>
    <div class="ppopts" role="radiogroup" aria-labelledby=${title}>
      ${chrome.profiles.map(
        (p) => html`<label class="ppopt"><input type="radio" name=${group} .value=${p.dir} .checked=${state.selected === p.dir} @change=${() => { on.select(p.dir); }} /><span>${profileLabel(p)}</span></label>`,
      )}
    </div>
    <label class="ppmem"><input type="checkbox" .checked=${state.remember} @change=${(e: Event) => { on.remember(e.target instanceof HTMLInputElement && e.target.checked); }} /><span>Remember my choice</span></label>
    <div class="ppbtns">
      <button class="btn pri" data-act="pp-open" ?disabled=${state.selected === undefined} @click=${on.open}>Open</button>
      ${state.editing && chrome.defaultProfile !== undefined ? html`<button class="btn" data-act="pp-clear" @click=${on.clear}>Clear default</button>` : nothing}
    </div>
  </div>`;
}

/** Keyboard focus on the selected profile, or the first one, once the picker is drawn. */
export function focusPicker(root: ParentNode): void {
  const radio = root.querySelector('.ppick input[type=radio]:checked') ?? root.querySelector('.ppick input[type=radio]');
  if (radio instanceof HTMLElement) radio.focus();
}
