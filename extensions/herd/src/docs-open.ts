import { HERD_DOCS, type DocsSection } from '@herd/model';

/** Opens a part of the guide. The address comes from the model, never from the webview message. */
export function openDocs(section: DocsSection, open: (url: string) => void): void {
  open(HERD_DOCS[section]);
}
