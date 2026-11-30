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

const HEADER = /^(\S+) (\S+)$/;
const INVENTORY = /^\s+(Skills|Agents|Hooks|MCP servers|LSP servers) \(\d+\)(?:\s+(.*))?$/;
const ALWAYS_ON = /^\s+Always-on:\s+~([\d.,]+k?) tok/;
const PART_ROW = /^\s+(\S+)\s+~([\d.,]+k?)\s+~([\d.,]+k?)\s*$/;
const HARNESS_NOTE = /\s*\(harness-only[^)]*\)\s*$/;

/** Reads "~1,991", "~1.3k" and "~410" (without the tilde) into a number. */
function tokens(text: string): number | undefined {
  const k = text.endsWith('k');
  const value = Number.parseFloat((k ? text.slice(0, -1) : text).replaceAll(',', ''));
  if (!Number.isFinite(value)) return undefined;
  return k ? Math.round(value * 1000) : value;
}

function names(list: string | undefined): string[] {
  if (list === undefined) return [];
  return list
    .replace(HARNESS_NOTE, '')
    .split(',')
    .map((n) => n.trim())
    .filter((n) => n !== '');
}

/** Parses the text of `claude plugin details <id>`. Returns null when the header or the inventory is missing. */
export function parsePluginDetails(text: string): PluginDetails | null {
  const lines = text.split('\n').map((l) => l.trimEnd());
  const header = lines.map((l) => HEADER.exec(l)).find((m) => m !== null);
  const name = header?.[1];
  const version = header?.[2];
  if (name === undefined || version === undefined) return null;
  const lists: Record<string, string[]> = {};
  const parts: Record<string, PluginPartCost> = {};
  let description = '';
  let alwaysOn: number | undefined;
  let inventorySeen = false;
  let inTable = false;
  for (const line of lines) {
    const desc = /^\s+Description:\s*(.*)$/.exec(line);
    if (desc?.[1] !== undefined) description = desc[1];
    const inv = INVENTORY.exec(line);
    if (inv?.[1] !== undefined) {
      inventorySeen = true;
      lists[inv[1]] = names(inv[2]);
    }
    const total = ALWAYS_ON.exec(line);
    if (total?.[1] !== undefined) alwaysOn = tokens(total[1]);
    if (line.startsWith('Per-component')) inTable = true;
    else if (inTable) {
      const row = PART_ROW.exec(line);
      const rowAlways = row?.[2] === undefined ? undefined : tokens(row[2]);
      const rowInvoke = row?.[3] === undefined ? undefined : tokens(row[3]);
      if (row?.[1] !== undefined && rowAlways !== undefined && rowInvoke !== undefined) parts[row[1]] = { alwaysOn: rowAlways, onInvoke: rowInvoke };
    }
  }
  if (!inventorySeen) return null;
  return {
    name,
    version,
    description,
    skills: lists['Skills'] ?? [],
    agents: lists['Agents'] ?? [],
    hooks: lists['Hooks'] ?? [],
    mcpServers: lists['MCP servers'] ?? [],
    ...(alwaysOn === undefined ? {} : { alwaysOn }),
    parts,
  };
}
