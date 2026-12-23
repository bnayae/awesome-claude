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
  /** Cost per part name. Read with Object.hasOwn: a name such as "constructor" is not a part unless listed. */
  readonly parts: Readonly<Record<string, PluginPartCost>>;
}

export interface InstalledPlugin {
  readonly id: string;
  readonly version: string;
  readonly scope: string;
  readonly enabled: boolean;
  readonly installedAt: string;
  readonly lastUpdated: string;
  readonly projectPath?: string;
  /** The plugin's install folder. Its `plugin.json` can name a web page. */
  readonly installPath?: string;
  /** Names of the MCP servers the plugin declares (the keys of `mcpServers`). */
  readonly mcpServers: readonly string[];
}

export interface AvailablePlugin {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly marketplace: string;
  readonly installCount?: number;
  /** The web page of the plugin, read from an object `source`. */
  readonly web?: string;
}

export type ScopeName = 'user' | 'project' | 'local';

/** The parts of one settings file the catalog reads. */
export interface ScopeSettings {
  readonly enabledPlugins: Readonly<Record<string, boolean>>;
  readonly skillOverrides: Readonly<Record<string, string>>;
  readonly deniedAgents: readonly string[];
  /** Names from `Skill(<name>)` deny rules with no wildcard, such as `mattpocock-skills:wizard`. */
  readonly deniedSkills: readonly string[];
  /**
   * Deny rules that block plugin skills beyond one exact name, as written: `Skill`, `Skill(*)`, `Skill(<plugin>:*)` and
   * `Skill(<skill>)`. `Skill(<skill>)` is also in `deniedSkills`; that list only matches a plugin skill by its full
   * `<plugin>:<skill>` name, so the rule never counts twice.
   */
  readonly widerSkillRules: readonly string[];
  readonly error?: string;
}

/** A skill or agent the user wrote themselves (not from a plugin). */
export interface OwnItem {
  readonly name: string;
  readonly description: string;
  readonly scope: 'user' | 'project';
  readonly path: string;
}

export interface McpEntry {
  readonly name: string;
  readonly scope: ScopeName;
  readonly disabled: boolean;
}
