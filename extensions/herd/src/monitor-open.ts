import { isMonitorUrl, type HerdState } from '@herd/model';

/**
 * The URL to open for an agent: read from the host's own state, never from the webview message,
 * and checked again here. Returns the parsed form that was checked, not the raw string. Null when
 * there is none or it fails the rule.
 */
export function monitorUrlToOpen(state: HerdState | undefined, agentId: string): string | null {
  const url = state?.agents[agentId]?.monitorUrl;
  return url !== undefined && isMonitorUrl(url) ? new URL(url).href : null;
}
