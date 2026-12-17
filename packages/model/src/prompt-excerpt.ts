/** The longest prompt kept from a hook event, in characters. */
export const PROMPT_MAX = 4000;
/** The longest task summary kept on a session, in characters. */
export const SUMMARY_MAX = 140;

const EXCERPT_LINES = 3;
const EXCERPT_LINE_MAX = 120;

/**
 * A short text of a prompt: its first 3 non-empty lines, each trimmed and cut at 120 characters.
 * `cut` is true when a line was cut or more lines followed; the text then ends with `\n...`.
 */
export function promptExcerpt(prompt: string): { readonly text: string; readonly cut: boolean } {
  const lines = prompt.split('\n').map((line) => line.trim()).filter((line) => line !== '');
  const kept = lines.slice(0, EXCERPT_LINES).map((line) => (line.length > EXCERPT_LINE_MAX ? line.slice(0, EXCERPT_LINE_MAX) : line));
  const cut = lines.length > EXCERPT_LINES || lines.slice(0, EXCERPT_LINES).some((line) => line.length > EXCERPT_LINE_MAX);
  const text = kept.join('\n');
  return { text: cut ? `${text}\n...` : text, cut };
}
