const MAX_LENGTH = 512;
const PATH = /^\/(artifact|artifacts|public\/artifacts)\/[A-Za-z0-9_-]+\/?$/;

/** True only for a claude.ai artifact page: https, host exactly `claude.ai`, no credentials or port. */
export function isMonitorUrl(url: string): boolean {
  if (url.length > MAX_LENGTH) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return parsed.protocol === 'https:' && parsed.hostname === 'claude.ai' && parsed.username === '' && parsed.password === '' && parsed.port === '' && PATH.test(parsed.pathname);
}
