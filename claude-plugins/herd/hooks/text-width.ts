// Terminal display width, for the rows the pane wraps itself. A terminal draws emoji and East Asian wide characters
// two columns wide, and combining marks, variation selectors and joiners take no column of their own.

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/** Takes no column: combining marks, variation selectors, zero-width joiner and spaces, other format characters. */
const ZERO = /^[\p{M}\p{Cf}︀-️]+$/u
/** Drawn as an emoji (two columns): emoji presentation, or text presentation turned emoji by U+FE0F, or a keycap. */
const EMOJI = /\p{Emoji_Presentation}|\p{Extended_Pictographic}️|⃣/u
/** East Asian Wide and Fullwidth ranges (Unicode UAX 11), the common blocks. */
const WIDE = /[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦\u{20000}-\u{3FFFD}]/u

/** The user-perceived characters of `text`, in order. */
export function graphemes(text: string): string[] {
  return [...segmenter.segment(text)].map((s) => s.segment)
}

/** Columns one grapheme takes: 0, 1 or 2. */
export function graphemeWidth(g: string): number {
  if (g === '' || ZERO.test(g)) return 0
  return EMOJI.test(g) || WIDE.test(g) ? 2 : 1
}

/** Columns `text` takes in a terminal. */
export function textWidth(text: string): number {
  return graphemes(text).reduce((sum, g) => sum + graphemeWidth(g), 0)
}

/** The longest start of `text` that fits in `columns`, and the rest. Never splits a grapheme. */
export function splitAtWidth(text: string, columns: number): { readonly head: string; readonly rest: string } {
  let used = 0
  let head = ''
  const parts = graphemes(text)
  let i = 0
  for (; i < parts.length; i += 1) {
    const g = parts[i] ?? ''
    const w = graphemeWidth(g)
    if (used + w > columns) break
    used += w
    head += g
  }
  return { head, rest: parts.slice(i).join('') }
}
