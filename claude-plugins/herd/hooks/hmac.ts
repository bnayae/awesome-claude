// HMAC-SHA256 for the mod, from `crypto.subtle.digest` alone (no Node, no importKey in the mod environment).

/** A fresh byte array. Its type is what `crypto.subtle.digest` takes on every TypeScript version. */
function bytes(length: number) {
  return new Uint8Array(length)
}
type Bytes = ReturnType<typeof bytes>

export function hex(data: ArrayBuffer | Bytes): string {
  return [...new Uint8Array(data)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function copy(source: ArrayLike<number>): Bytes {
  const out = bytes(source.length)
  out.set(source)
  return out
}

async function sha256(data: Bytes): Promise<Bytes> {
  return copy(new Uint8Array(await crypto.subtle.digest('SHA-256', data)))
}

function concat(a: Bytes, b: Bytes): Bytes {
  const out = bytes(a.length + b.length)
  out.set(a, 0)
  out.set(b, a.length)
  return out
}

/** HMAC-SHA256 (RFC 2104). */
export async function hmacSha256(key: string, message: string): Promise<string> {
  const enc = new TextEncoder()
  let k = copy(enc.encode(key))
  if (k.length > 64) k = await sha256(k)
  const block = bytes(64)
  block.set(k)
  const ipad = copy(block.map((b) => b ^ 0x36))
  const opad = copy(block.map((b) => b ^ 0x5c))
  const inner = await sha256(concat(ipad, copy(enc.encode(message))))
  return hex(await sha256(concat(opad, inner)))
}

/** The service's proof for a challenge: HMAC-SHA256 over `challenge:<challenge>` with the answer key. */
export function proof(answerKey: string, challenge: string): Promise<string> {
  return hmacSha256(answerKey, `challenge:${challenge}`)
}
