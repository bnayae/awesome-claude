/**
 * The environment of a hook script in a test. A script may start the real bundled service, for example when a busy
 * computer makes a request time out. Then that service must not see the owner's sessions, and must end soon by itself.
 */
export const scriptEnv = (home: string, over: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({ ...process.env, HERD_HOME: home, HERD_CLAUDE: 'false', HERD_SUMMARY: 'off', HERD_IDLE_STOP_MS: '5000', ...over });
