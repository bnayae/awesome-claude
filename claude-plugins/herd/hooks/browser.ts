// Opens an address in the system browser. The band's link would open inside the VS Code chat panel,
// so its button runs the platform's opener instead. Nothing runs without a press.
import type { EngineInterface } from 'claude-code'

const LIMIT_MS = 3_000

export type Platform = 'darwin' | 'win32' | 'linux'

/** The command that opens `url` in the default browser of `platform`. */
export function browserCommand(platform: Platform, url: string): readonly string[] {
  if (platform === 'darwin') return ['open', url]
  // Not `cmd /c start`: cmd would read `&` in the address as a second command.
  if (platform === 'win32') return ['rundll32', 'url.dll,FileProtocolHandler', url]
  return ['xdg-open', url]
}

/**
 * The engine has no platform field and a mod has no `process`, so ask the machine: `uname` answers on
 * macOS and Linux. When it cannot run, it is Windows if the OS variable says so.
 */
let detected: Platform | undefined

async function platformOf($: EngineInterface): Promise<Platform> {
  detected ??= await detectPlatform($)
  return detected
}

async function detectPlatform($: EngineInterface): Promise<Platform> {
  const uname = await $.process.run(['uname', '-s'], { timeoutMs: LIMIT_MS }).catch(() => null)
  if (uname !== null && uname.exitCode === 0) return uname.stdout.trim() === 'Darwin' ? 'darwin' : 'linux'
  const os = await $.env.get('OS').catch(() => undefined)
  return os === 'Windows_NT' ? 'win32' : 'linux'
}

/** The canonical address of a web link, or null for anything else (other schemes, a leading `-`, junk). */
export function webHref(url: string): string | null {
  if (url.startsWith('-')) return null
  try {
    const u = new URL(url)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null
  } catch {
    return null
  }
}

/**
 * The toast text after a failed open. With `hideAddress`, no part of the address is repeated:
 * a monitor address carries its token.
 */
export function openFailureText(stderr: string, href: string, hideAddress: boolean): string {
  const reason = stderr.trim()
  return `Could not open the browser: ${(hideAddress ? withoutAddress(reason, href) : reason) || 'the opener gave no reason'}`
}

/** `text` with each word that holds `://`, the host of `href` or its `t` value replaced by `the address`. */
function withoutAddress(text: string, href: string): string {
  const u = URL.canParse(href) ? new URL(href) : null
  const token = u?.searchParams.get('t') ?? ''
  const marks = ['://', u?.host ?? '', token].filter((m) => m !== '')
  return text.replace(/\S+/g, (word) => (marks.some((m) => word.includes(m)) ? 'the address' : word))
}

export async function openInBrowser($: EngineInterface, url: string, hideAddress = false): Promise<void> {
  const href = webHref(url)
  if (href === null) {
    $.ui.toast('Could not open the browser: not a web link')
    return
  }
  const result = await $.process.run([...browserCommand(await platformOf($), href)], { timeoutMs: LIMIT_MS }).catch(() => null)
  if (result === null || result.exitCode !== 0) {
    $.ui.toast(openFailureText(result?.stderr ?? '', href, hideAddress))
  }
}
