/** The one read of a rule file, for the judge's reader and the pane's routes. A repo's file must not block the service. */
import { closeSync, constants, fstatSync, openSync, readSync, statSync } from 'node:fs';
import { errorCode } from './error-code.js';

/** 256 KB. */
export const RULE_FILE_MAX_BYTES = 262_144;
export const TOO_BIG = 'rule file is larger than 256 KB';
const NOT_REGULAR = 'rule file is not a regular file';

/** `error` is a fixed text with at most a code, never file text. */
export type RuleFileRead =
  | { readonly kind: 'ok'; readonly bytes: Buffer }
  | { readonly kind: 'missing' }
  | { readonly kind: 'bad'; readonly error: string };

/** At most one byte over the limit, also when the file grows while it is read. */
function readBounded(fd: number): Buffer {
  const buffer = Buffer.alloc(RULE_FILE_MAX_BYTES + 1);
  let length = 0;
  while (length < buffer.length) {
    const count = readSync(fd, buffer, length, buffer.length - length, null);
    if (count === 0) break;
    length += count;
  }
  return Buffer.from(buffer.subarray(0, length));
}

export function readRuleFile(file: string): RuleFileRead {
  try {
    // Before the open, as to open a device can already do something.
    if (!statSync(file).isFile()) return { kind: 'bad', error: NOT_REGULAR };
    // The path can lead to another file by now: the open must not wait for a FIFO, and the checks count for what is open.
    const fd = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile()) return { kind: 'bad', error: NOT_REGULAR };
      if (stat.size > RULE_FILE_MAX_BYTES) return { kind: 'bad', error: TOO_BIG };
      const bytes = readBounded(fd);
      return bytes.length > RULE_FILE_MAX_BYTES ? { kind: 'bad', error: TOO_BIG } : { kind: 'ok', bytes };
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    const code = errorCode(error);
    return code === 'ENOENT' || code === 'ENOTDIR' ? { kind: 'missing' } : { kind: 'bad', error: `rule file could not be read (${code})` };
  }
}
