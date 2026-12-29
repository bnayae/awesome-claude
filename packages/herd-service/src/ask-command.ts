import { parseAskSpec, type AskSpec } from '@herd/model';

/** A run of the plugin's own `ask.mjs`, then its session id. The plugin folder can differ from this service's: each version has its own. */
const ASK_CALL = /^\s*node\s+(?:"[^"]*|'[^']*|)\bherd\b[^\s"']*[\\/]scripts[\\/]ask\.mjs["']?\s+["']?([^\s"']+)["']?\s+/;
/** One shell word that holds only itself: nothing in it is filled in by the shell, and nothing follows it. */
const PLAIN_WORD = /^(?:'[^']*'|"(?:[^"\\$`!]|\\["\\$`])*"|\\')+\s*$/;
/** An ask that the service takes is shorter. */
const ASK_CALL_MAX = 10_000;

/** The session that a command of the plugin's `ask.mjs` asks for, and the rest of the command. */
function askCall(command: string): { readonly sessionId: string; readonly rest: string } | undefined {
  const match = command.length <= ASK_CALL_MAX ? ASK_CALL.exec(command) : null;
  return match?.[1] === undefined ? undefined : { sessionId: match[1], rest: command.slice(match[0].length) };
}

export const isAskCommand = (sessionId: string, command: string): boolean => askCall(command)?.sessionId === sessionId;

function wordOf(text: string): string | undefined {
  if (!PLAIN_WORD.test(text)) return undefined;
  return text.trim().replace(/'([^']*)'|"((?:[^"\\]|\\.)*)"|\\'/g, (_all, single?: string, double?: string) => single ?? double?.replace(/\\(.)/g, '$1') ?? "'");
}

/** True when the command does nothing but open this very question for the session. False also when it cannot be read for sure. */
export function opensAsk(command: string, sessionId: string, spec: AskSpec): boolean {
  const call = askCall(command);
  const word = call?.sessionId === sessionId ? wordOf(call.rest) : undefined;
  if (word === undefined) return false;
  try {
    const asked = parseAskSpec(JSON.parse(word));
    return asked !== null && JSON.stringify(asked) === JSON.stringify(spec);
  } catch {
    return false;
  }
}
