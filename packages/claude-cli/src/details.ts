export interface PluginPartCost {
  readonly alwaysOn: number;
  readonly onInvoke: number;
}

/** What `claude plugin details` reports for one plugin. Token counts are the CLI's rounded estimates. */
export interface PluginDetails {
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly skills: string[];
  readonly agents: string[];
  readonly hooks: string[];
  readonly mcpServers: string[];
  readonly alwaysOn?: number;
  readonly parts: Readonly<Record<string, PluginPartCost>>;
}

const HEADER = /^([^\s:]+) (\d\S*)$/;
const INVENTORY = /^\s+(Skills|Agents|Hooks|MCP servers|LSP servers) \((\d+)\)(?:\s+(.*))?$/;
const ALWAYS_ON = /^\s+Always-on:\s+(~\S+) tok/;
const PART_ROW = /^\s+(\S+)\s+(~\S+)\s+(~\S+)\s*$/;
const TOKEN = /^~(\d[\d,]*(?:\.\d+)?)(k)?$/;
const HARNESS_NOTE = /\s*\(harness-only[^)]*\)\s*$/;

/** Reads a whole token such as "~1,991", "~1.3k" or "~410". Anything else gives undefined, never a prefix. */
function tokens(text: string): number | undefined {
  const match = TOKEN.exec(text);
  const digits = match?.[1];
  if (digits === undefined) return undefined;
  const value = Number.parseFloat(digits.replaceAll(',', ''));
  return match?.[2] === undefined ? value : Math.round(value * 1000);
}

function names(list: string | undefined): string[] {
  if (list === undefined) return [];
  return list
    .replace(HARNESS_NOTE, '')
    .split(',')
    .map((n) => n.trim())
    .filter((n) => n !== '');
}

/**
 * Parses the text of `claude plugin details <id>`. Returns null when the first line is not
 * "name version", the inventory is missing, a count differs from its names, or a number is not whole.
 * When a part name repeats, the last row wins.
 */
export function parsePluginDetails(text: string): PluginDetails | null {
  const lines = text.split('\n').map((l) => l.trimEnd());
  const header = HEADER.exec(lines.find((l) => l.trim() !== '') ?? '');
  const name = header?.[1];
  const version = header?.[2];
  if (name === undefined || version === undefined) return null;
  const lists = new Map<string, string[]>();
  // Null prototype: a part named "constructor" or "__proto__" must not read as an inherited member.
  // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- Object.create returns any; the type is fixed by the annotation
  const parts: Record<string, PluginPartCost> = Object.create(null);
  let description = '';
  let alwaysOn: number | undefined;
  let inTable = false;
  for (const line of lines) {
    const desc = /^\s+Description:\s*(.*)$/.exec(line);
    if (desc?.[1] !== undefined) description = desc[1];
    const inv = INVENTORY.exec(line);
    if (inv?.[1] !== undefined) {
      const list = names(inv[3]);
      if (list.length !== Number(inv[2])) return null;
      lists.set(inv[1], list);
    }
    const total = ALWAYS_ON.exec(line);
    if (total?.[1] !== undefined) {
      alwaysOn = tokens(total[1]);
      if (alwaysOn === undefined) return null;
    }
    if (line.startsWith('Per-component')) inTable = true;
    else if (inTable) {
      const row = PART_ROW.exec(line);
      if (row?.[1] === undefined || row[2] === undefined || row[3] === undefined) continue;
      const rowAlways = tokens(row[2]);
      const rowInvoke = tokens(row[3]);
      if (rowAlways === undefined || rowInvoke === undefined) return null;
      parts[row[1]] = { alwaysOn: rowAlways, onInvoke: rowInvoke };
    }
  }
  if (lists.size === 0) return null;
  return {
    name,
    version,
    description,
    skills: lists.get('Skills') ?? [],
    agents: lists.get('Agents') ?? [],
    hooks: lists.get('Hooks') ?? [],
    mcpServers: lists.get('MCP servers') ?? [],
    ...(alwaysOn === undefined ? {} : { alwaysOn }),
    parts,
  };
}
