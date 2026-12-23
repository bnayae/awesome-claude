type Env = Readonly<Record<string, string | undefined>>;

/** HERD_SUMMARY=off turns off both Haiku calls: the prompt summary and the turn-end judge. */
export function summaryEnabled(env: Env): boolean {
  return env['HERD_SUMMARY'] !== 'off';
}

/** HERD_AUTO=off turns off the auto judge; HERD_SUMMARY=off turns off every Haiku call, so it too. */
export function autoEnabled(env: Env): boolean {
  return env['HERD_AUTO'] !== 'off' && summaryEnabled(env);
}
