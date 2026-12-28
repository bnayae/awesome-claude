import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'vitest';
import { buildShell, shellPolicy } from './page-shell.js';

const template = readFileSync(path.join(import.meta.dirname, '../../../claude-plugins/herd/skills/monitor/assets/monitor.html'), 'utf8');

/** The text between the bare `<tag>` and `</tag>`, for every inline block. */
function blocks(html: string, tag: 'style' | 'script'): string[] {
  return [...html.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g'))].map((m) => m[1] ?? '');
}

const hash = (text: string): string => createHash('sha256').update(text, 'utf8').digest('base64');

describe('buildShell', () => {
  test('fills the title and project, escaped, with an empty status line, and points fonts and the app script at the service', () => {
    const shell = buildShell(template, 'abc', 'My <b> & "job"', 'api · main');
    expect(shell).toContain('<title>My &lt;b&gt; &amp; &quot;job&quot;</title>');
    expect(shell).toContain('<h1>My &lt;b&gt; &amp; &quot;job&quot;</h1>');
    expect(shell).toContain('<div class="project" id="project">api · main</div>');
    expect(shell).toContain('<div class="sub" id="sub"></div>');
    expect(shell).not.toContain('__TITLE__');
    expect(shell).not.toContain('__PROJECT__');
    expect(shell).not.toContain('__SUBTITLE__');
    expect(shell).not.toContain('fonts.googleapis.com');
    expect(shell).toContain('<link rel="stylesheet" href="/m/abc/fonts.css">');
    const app = shell.indexOf('<script src="/m/abc/app.js"></script>');
    expect(app).toBeGreaterThan(-1);
    expect(app).toBeLessThan(shell.indexOf('<script>'));
  });

  test("escapes a single quote and leaves `$` patterns alone", () => {
    const shell = buildShell(template, 'abc', "it's $& $1", "o'k");
    expect(shell).toContain('<title>it&#39;s $&amp; $1</title>');
    expect(shell).toContain('>o&#39;k</div>');
  });

  test('a title that closes the title tag adds no script', () => {
    const shell = buildShell(template, 'abc', '</title><script>alert(1)</script>', '<script>x</script>');
    const scripts = [...shell.matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
    expect(scripts).toEqual(['<script src="/m/abc/app.js">', '<script>']);
    expect(shell).not.toContain('alert(1)</script>');
  });

  test('the inline style and script stay byte for byte, whatever the title', () => {
    for (const title of ['one', '</style><style>body{}</style>']) {
      const shell = buildShell(template, 'abc', title, 'r · b');
      expect(blocks(shell, 'style')).toEqual(blocks(template, 'style'));
      expect(blocks(shell, 'script')).toEqual(blocks(template, 'script'));
    }
  });
});

describe('shellPolicy', () => {
  test('allows the two inline blocks by hash and fonts from the service, nothing inline or outside', () => {
    const [style] = blocks(template, 'style');
    const [script] = blocks(template, 'script');
    if (style === undefined || script === undefined) throw new Error('template has no inline blocks');
    const policy = shellPolicy(template, 5000);
    expect(policy).toContain(`script-src 'self' 'sha256-${hash(script)}'`);
    expect(policy).toContain(`style-src 'self' 'sha256-${hash(style)}'`);
    expect(policy).toContain("font-src 'self'");
    // The page's socket goes to its own host, which page URLs make `localhost` or `127.0.0.1`. A CSP host cannot be an
    // IPv6 literal: Chrome logs an error for `ws://[::1]:<port>` on every load and ignores it, so it is not listed.
    expect(policy).toContain('connect-src ws://127.0.0.1:5000 ws://localhost:5000;');
    expect(policy).not.toContain('[::1]');
    expect(policy).toContain("default-src 'none'");
    expect(policy).not.toContain('unsafe-inline');
    expect(policy).not.toContain('https:');
  });

  test('throws for a template without exactly one inline style and one inline script', () => {
    expect(() => shellPolicy('<p>none</p>', 1)).toThrow();
    expect(() => shellPolicy('<style>a</style><script>b</script><script>c</script>', 1)).toThrow();
    expect(() => shellPolicy('<style>a</style><style>b</style><script>c</script>', 1)).toThrow();
    expect(() => shellPolicy('<style>a</style><script>b</script>', 1)).not.toThrow();
  });
});
