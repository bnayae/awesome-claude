// Webview entry: styles, the <fleet-context-catalog> element, and the message bridge to the extension.
import { CatalogView } from './app.js';
import type { FromWebview } from './messages.js';
import { STYLES } from './styles.js';

interface VsCodeApi {
  postMessage(message: FromWebview): void;
}
declare function acquireVsCodeApi(): VsCodeApi;

const vscode = acquireVsCodeApi();
// A constructable stylesheet needs no inline <style>, so the CSP can forbid inline styles.
const sheet = new CSSStyleSheet();
sheet.replaceSync(STYLES);
document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];

const view = new CatalogView();
view.post = (message) => {
  vscode.postMessage(message);
};
document.body.append(view);
window.addEventListener('message', (event: MessageEvent<unknown>) => {
  view.receive(event.data);
});
vscode.postMessage({ type: 'ready' });
