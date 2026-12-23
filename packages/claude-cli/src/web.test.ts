import { describe, expect, it } from 'vitest';
import { folderPage, httpsUrl, manifestPage, marketplaceWeb, repoPage, sourcePage } from './web.js';

describe('httpsUrl and repoPage', () => {
  it('keeps only https', () => {
    expect(httpsUrl('https://42crunch.com')).toBe('https://42crunch.com/');
    for (const bad of ['http://x.y', 'javascript:alert(1)', 'file:///etc/passwd', 'not a url', '', undefined]) expect(httpsUrl(bad)).toBeUndefined();
  });
  it('rejects a URL with a user name or a password', () => {
    expect(httpsUrl('https://github.com@evil.example/')).toBeUndefined();
    expect(httpsUrl('https://user:token@github.com/o/r')).toBeUndefined();
    expect(repoPage('https://token@github.com/o/r.git')).toBeUndefined();
    expect(httpsUrl('https://github.com/o/r')).toBe('https://github.com/o/r');
  });
  it('drops .git and the ending slash; refuses ssh', () => {
    expect(repoPage('https://github.com/neo4j-contrib/neo4j-skills.git')).toBe('https://github.com/neo4j-contrib/neo4j-skills');
    expect(repoPage('https://github.com/o/r/')).toBe('https://github.com/o/r');
    expect(repoPage('git@github.com:o/r.git')).toBeUndefined();
    expect(repoPage('http://github.com/o/r')).toBeUndefined();
  });
});

describe('folderPage', () => {
  it('builds a GitHub tree link', () => {
    expect(folderPage('https://github.com/adobe/skills.git', 'plugins/creative-cloud/adobe-for-creativity', 'main')).toBe('https://github.com/adobe/skills/tree/main/plugins/creative-cloud/adobe-for-creativity');
    expect(folderPage('https://github.com/o/r', './plugins/my plugin/')).toBe('https://github.com/o/r/tree/HEAD/plugins/my%20plugin');
    expect(folderPage('https://github.com/o/r', 'p', 'release/v1')).toBe('https://github.com/o/r/tree/release/v1/p');
  });
  it('falls back to the repository page', () => {
    expect(folderPage('https://github.com/o/r', './')).toBe('https://github.com/o/r');
    expect(folderPage('https://github.com/o/r', '../x')).toBe('https://github.com/o/r');
    expect(folderPage('https://github.com/o/r')).toBe('https://github.com/o/r');
    expect(folderPage('https://gitlab.com/o/r.git', 'plugins/x')).toBe('https://gitlab.com/o/r');
    expect(folderPage(undefined, 'x')).toBeUndefined();
  });
});

describe('sourcePage', () => {
  it('reads object sources only', () => {
    expect(sourcePage({ source: 'git-subdir', url: 'https://github.com/anthropics/claude-plugins-official', path: 'plugins/frontend-design', sha: 'c93' })).toBe('https://github.com/anthropics/claude-plugins-official/tree/HEAD/plugins/frontend-design');
    expect(sourcePage({ source: 'url', url: 'https://github.com/o/r.git', sha: 'x' })).toBe('https://github.com/o/r');
    expect(sourcePage({ source: 'github', repo: 'o/r' })).toBe('https://github.com/o/r');
    for (const none of ['./plugins/x', { source: 'command', command: 'x' }, { source: 'url', url: 'git@github.com:o/r.git' }, null, 3]) expect(sourcePage(none)).toBeUndefined();
  });
});

describe('marketplaceWeb', () => {
  const github = { name: 'awesome-claude', source: 'github', repo: 'bnayae/awesome-claude' };
  it('links a relative source to its folder in the marketplace repository', () => {
    const web = marketplaceWeb(github, { plugins: [{ name: 'herd', source: './claude-plugins/herd' }, { name: 'root', source: './' }] });
    expect(web.page).toBe('https://github.com/bnayae/awesome-claude');
    expect([...web.plugins]).toEqual([['herd', 'https://github.com/bnayae/awesome-claude/tree/HEAD/claude-plugins/herd'], ['root', 'https://github.com/bnayae/awesome-claude']]);
  });
  it('prefers an https homepage, then the source', () => {
    const home = 'https://github.com/anthropics/claude-plugins-public/tree/main/plugins/agent-sdk-dev';
    const web = marketplaceWeb(github, { plugins: [{ name: 'a', source: './plugins/a', homepage: home }, { name: 'b', source: { source: 'url', url: 'https://github.com/o/b.git' }, homepage: 'http://b.example' }] });
    expect(web.plugins.get('a')).toBe(home);
    expect(web.plugins.get('b')).toBe('https://github.com/o/b');
  });
  it('reads a git url row and metadata.pluginRoot', () => {
    const web = marketplaceWeb({ name: 'animate', source: 'git', url: 'https://github.com/cth9191/animate.git' }, { metadata: { pluginRoot: './plugins' }, plugins: [{ name: 'fmt', source: 'formatter' }] });
    expect(web.page).toBe('https://github.com/cth9191/animate');
    expect(web.plugins.get('fmt')).toBe('https://github.com/cth9191/animate/tree/HEAD/plugins/formatter');
  });
  it('a directory marketplace links only object sources', () => {
    const web = marketplaceWeb({ name: 'local', source: 'directory' }, { plugins: [{ name: 'rel', source: './x' }, { name: 'obj', source: { source: 'github', repo: 'o/r' } }] });
    expect(web.page).toBeUndefined();
    expect([...web.plugins]).toEqual([['obj', 'https://github.com/o/r']]);
  });
  it('skips what it cannot read', () => {
    expect([...marketplaceWeb(github, { plugins: [null, 3, { source: './x' }, { name: 'ok', source: './ok' }] }).plugins.keys()]).toEqual(['ok']);
    for (const bad of [undefined, null, [], { plugins: 'no' }]) expect(marketplaceWeb(github, bad)).toEqual({ page: 'https://github.com/bnayae/awesome-claude', plugins: new Map() });
  });
});

describe('manifestPage', () => {
  it('prefers homepage, then repository', () => {
    expect(manifestPage({ homepage: 'https://www.docker.com/', repository: 'https://github.com/docker/skills' })).toBe('https://www.docker.com/');
    expect(manifestPage({ repository: 'https://github.com/vercel/vercel-plugin.git' })).toBe('https://github.com/vercel/vercel-plugin');
    expect(manifestPage({ homepage: 'http://x.y' })).toBeUndefined();
    expect(manifestPage(null)).toBeUndefined();
    expect(manifestPage({ homepage: 'http://x.y', repository: 'https://github.com/o/r' })).toBe('https://github.com/o/r');
    expect(manifestPage({ repository: 'git@github.com:o/r.git' })).toBeUndefined();
  });
});
