// Arguments for `vsce package` (scripts/package.ts).

/** Workspace dependencies are bundled by esbuild, so vsce must not try to resolve node_modules. */
export function vscePackageArgs(vsixFile: string, preRelease: boolean): string[] {
  const args = ['package', '--no-dependencies', '--allow-missing-repository', '--out', vsixFile];
  return preRelease ? [...args, '--pre-release'] : args;
}
