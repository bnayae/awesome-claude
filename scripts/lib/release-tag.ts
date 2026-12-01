// The release gate (publish.yml): a v* tag publishes only when it names the version that every
// published extension carries. One tag publishes Fleet and Context together, so they move in lockstep.

export interface ReleaseManifest {
  readonly name: string;
  readonly version: string;
}

/**
 * What stops `tag` from publishing `manifests`, one line per problem; empty when it may publish.
 * The Marketplace takes only `major.minor.patch` (no `-rc.1`); the pre-release channel is a flag
 * on `vsce publish`, not part of the version.
 */
export function releaseProblems(tag: string, manifests: readonly ReleaseManifest[]): string[] {
  const version = /^v(\d+\.\d+\.\d+)$/.exec(tag)?.[1];
  if (version === undefined) return [`${tag || '(no tag)'}: a release tag is v<major>.<minor>.<patch>, for example v0.1.0`];
  if (manifests.length === 0) return [`${tag}: no extensions to publish`];
  return manifests
    .filter((m) => m.version !== version)
    .map((m) => `${m.name} is at ${m.version}, but the tag is ${tag}: bump its package.json version or fix the tag`);
}
