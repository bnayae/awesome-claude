const REQUIRED = ['extension/package.json', 'extension/dist/extension.js'] as const;

/**
 * Checks the file list of a packaged VSIX. Everything must be bundled into dist/, so
 * node_modules, sources, tests, and source maps in the package mean the build went wrong.
 */
/** `extraRequired`: files one extension must ship, from its package.json `fleet.vsixRequires`. */
export function checkVsixEntries(entries: readonly string[], extraRequired: readonly string[] = []): { ok: boolean; problems: string[] } {
  const problems: string[] = [];
  for (const required of [...REQUIRED, ...extraRequired]) {
    if (!entries.includes(required)) problems.push(`missing ${required}`);
  }
  for (const entry of entries) {
    if (entry.includes('node_modules/')) problems.push(`unexpected dependency file ${entry}`);
    else if (entry.includes('/src/')) problems.push(`unexpected source file ${entry}`);
    else if (entry.includes('/test/')) problems.push(`unexpected test file ${entry}`);
    else if (entry.endsWith('.map')) problems.push(`unexpected source map ${entry}`);
  }
  return { ok: problems.length === 0, problems };
}

const WORKSPACE_REQUIRE = /require\(\s*["'](@fleet\/[^"'/]+)/g;

/**
 * Checks the production bundle. Workspace packages must be inlined by esbuild: the VSIX ships
 * no node_modules, so a runtime require of one fails when the installed extension activates.
 */
export function checkBundle(code: string): string[] {
  return [...code.matchAll(WORKSPACE_REQUIRE)].map(
    (m) => `bundle requires workspace package ${m[1] ?? ''} at runtime`,
  );
}
