import { createHash } from 'node:crypto';

/** The page fonts: one `@font-face` per file, and each file's woff2 bytes by name. */
export interface PageFonts {
  readonly css: string;
  readonly files: Readonly<Record<string, Uint8Array>>;
}

/** The template's two inline blocks, opening and closing tags included. Shell edits never touch them. */
const INLINE_BLOCK = /(<style>[\s\S]*?<\/style>|<script>[\s\S]*?<\/script>)/;
const GOOGLE_FONTS = /<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com\/[^"]*">\n?/g;

const ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);
}

/**
 * The page at `/m/<sessionId>`: the task page template with its title and project line filled in (escaped),
 * fonts from the service instead of Google, and the app script loaded before the inline script.
 * The status line starts empty: the app script fills it, and only it knows the live state.
 * The inside of the inline `<style>` and `<script>` stays byte for byte: the content policy holds their hashes.
 */
export function buildShell(template: string, sessionId: string, title: string, project: string): string {
  const sid = escapeHtml(sessionId);
  const outside = (part: string): string =>
    part
      .replace(GOOGLE_FONTS, '')
      // Functions, not strings: a `$&` in a title must stay text.
      .replaceAll('__TITLE__', () => escapeHtml(title))
      .replaceAll('__PROJECT__', () => escapeHtml(project))
      .replaceAll('__SUBTITLE__', '');
  return template
    .split(INLINE_BLOCK)
    .map((part, i) => {
      if (i % 2 === 0) return outside(part);
      if (part.startsWith('<style>')) return `<link rel="stylesheet" href="/m/${sid}/fonts.css">\n${part}`;
      return `<script src="/m/${sid}/app.js"></script>\n${part}`;
    })
    .join('');
}

interface InlineHashes {
  readonly style: string;
  readonly script: string;
}

let cached: { readonly template: string; readonly hashes: InlineHashes } | undefined;

function sha256(text: string): string {
  return `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;
}

/** Hashes of the text inside the one inline `<style>` and the one inline `<script>`. Throws for any other count. */
function inlineHashes(template: string): InlineHashes {
  if (cached?.template === template) return cached.hashes;
  const styles = [...template.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)];
  const scripts = [...template.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
  const style = styles.length === 1 && styles[0]?.[0].startsWith('<style>') === true ? styles[0][1] : undefined;
  const script = scripts.length === 1 && scripts[0]?.[0].startsWith('<script>') === true ? scripts[0][1] : undefined;
  if (style === undefined || script === undefined) throw new Error('the page template needs exactly one inline <style> and one inline <script>');
  const hashes = { style: sha256(style), script: sha256(script) };
  cached = { template, hashes };
  return hashes;
}

const PAGE_POLICY_TAIL = "img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/**
 * The page's socket goes to its own host (`location.host`), and page URLs use `localhost` or `127.0.0.1`. A CSP host
 * cannot be an IPv6 literal: Chrome rejects `ws://[::1]:<port>` with a console error on every load, so it is not listed.
 */
function connectSrc(port: number): string {
  const p = String(port);
  return `connect-src ws://127.0.0.1:${p} ws://localhost:${p}`;
}

/** The content policy of the template page: the two inline blocks by hash, everything else from the service only. */
export function shellPolicy(template: string, port: number): string {
  const { style, script } = inlineHashes(template);
  return `default-src 'none'; script-src 'self' ${script}; style-src 'self' ${style}; font-src 'self'; ${connectSrc(port)}; ${PAGE_POLICY_TAIL}`;
}

/** The page without a template (tests that pass none): the app script alone. */
export function fallbackShell(sessionId: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Herd monitor</title>
</head>
<body>
<script type="module" src="/m/${escapeHtml(sessionId)}/app.js"></script>
</body>
</html>
`;
}

export function fallbackPolicy(port: number): string {
  return `default-src 'none'; script-src 'self'; style-src 'self'; ${connectSrc(port)}; ${PAGE_POLICY_TAIL}`;
}
