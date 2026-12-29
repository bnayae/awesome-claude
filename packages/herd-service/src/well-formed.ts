/** The text with each half character (a lone surrogate) as U+FFFD: a text loses them anyway on its way through a hook. */
export function wellFormed(text: string): string {
  return text.replace(/\p{Cs}/gu, '\uFFFD');
}
