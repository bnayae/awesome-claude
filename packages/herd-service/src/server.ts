import { randomBytes, timingSafeEqual } from 'node:crypto';
import { statSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { computeSetup, HERD_PLUGIN_VERSION, listAgents, listPlugins, type Exec, type SetupState } from '@herd/claude-cli';
import { countBranchCommits, resolvePlace, type GitRun } from '@herd/git';
import { addUsage, applyAgentsPoll, applyAskClose, applyAskOpen, applyCommits, applyHookEvent, applyMonitorLink, applyRebuild, applyShellJobEnd, applyShellJobId, applyTaskGuide, applyTaskItems, applyTaskReport, applyTaskSummary, applyTurnCard, isOwnerPrompt, promptExcerpt, AUTO_LOOP_CAP, parseAutoChangeRequest, parseAutoListRequest, parseAutoTrustRequest, dayKey, EMPTY_HERD, isDialogTool, isMonitorUrl, isRecord, parseAskAnswer, parseAskSpec, TASK_STATES, type AskAnswer, type AutoChangeAnswer, type AutoRulesView, type ChromeInfo, type DayKey, type DayStats, parseHookEvent, parseTaskItems, pictureMissing, projectLine, pruneStale, summarizeTool, usageKeyOf, type HerdState, type HookEvent, type OpenPageResult, type Place, type ScopedRule, type TaskState, type UsageDays } from '@herd/model';
import { WebSocketServer, type WebSocket } from 'ws';
import { isAlive } from './alive.js';
import { createAutoAnswers, type AnswerRule } from './auto-answers.js';
import type { DecideAuto } from './auto-decide.js';
import type { GateDeps } from './auto-gate.js';
import { appendAutoLog } from './auto-log.js';
import type { RuleAdmin } from './auto-rules-admin.js';
import { ruleRoot, type RuleScan, type UntrustedFile } from './auto-rules-store.js';
import { errorCode } from './error-code.js';
import { createChromeOpener, defaultChromeEnv, type ChromeEnv } from './chrome-opener.js';
import { readServiceInfo, removeServiceInfo, writeServiceInfo } from './discovery.js';
import { pageHostFor, pageTicket, pageUrl, SESSION_ID, type PageHost } from './page-access.js';
import { createPageClients, pageMessage, pageSocketSession, servePage, type PageAccess } from './page-clients.js';
import { buildShell, fallbackPolicy, fallbackShell, shellPolicy, type PageFonts } from './page-shell.js';
import { freshLinks, loadMonitorLinks, saveMonitorLinks, type MonitorLinks } from './monitor-links-store.js';
import { findPlace, TAKEOVER_TIMES, type TakeoverTimes } from './takeover.js';
import { freshGuides, loadTaskGuides, saveTaskGuides, type TaskGuides } from './task-guides-store.js';
import { loadUndoPauses, saveUndoPause } from './undo-pause.js';
import { loadHistory, saveHistory } from './history-store.js';
import { loadStats, saveStats } from './stats-store.js';
import { logService, type ServiceLogLine, type StopReason } from './service-log.js';
import type { Summarize } from './summarizer.js';
import type { ReadTurnEnd, TurnEnd } from './turn-reader.js';
import { loadUsage, saveUsage } from './usage-store.js';
import { rebuildFromTranscript } from './rebuild.js';
import { parseTranscriptLine, readNewLines, type ReadPoint } from './transcript.js';
import { rawText } from './ws-text.js';
import { parseAutoClose, parseAutoHold, parseAutoUndo, parseClientMessage, proveChallenge, PROTOCOL_VERSION, signAnswer, signContinue, signDialogAnswer, signNote, signPlanApproval, signPrompt, type Behavior, type ClientRole, type OpenChoice, type Pages, type ServerMessage } from './protocol.js';

export type { ChromeEnv } from './chrome-opener.js';

export interface ServerOptions {
  readonly home: string;
  readonly exec: Exec;
  readonly gitRun: GitRun;
  readonly pollMs: number;
  readonly idleStopMs: number;
  /** How long a service that gives no answer keeps its place. */
  readonly takeover?: TakeoverTimes;
  readonly permissionWaitMs: number;
  /** Plugin version the setup check expects, and the version `/health` reports. */
  readonly pluginVersion?: string;
  readonly now?: () => number;
  readonly log?: (line: string) => void;
  /** Called after the service stops itself: idle, or another service took over the file. `main` exits here. */
  readonly onIdleStop?: () => void;
  /** Wait before writing the stats file after a change (default 2 s). */
  readonly statsDebounceMs?: number;
  /** Extra event source, for example the fake source. Returns a stop function. */
  readonly source?: (emit: (event: HookEvent) => void) => () => void;
  /** The monitor page script served at `/m/<sessionId>/app.js`. */
  readonly pageAsset?: () => string;
  /** The task page template the shell at `/m/<sessionId>` is built from. Absent: a bare shell that loads the script. */
  readonly pageTemplate?: () => string;
  /** The fonts served at `/m/<sessionId>/fonts.css` and `/m/<sessionId>/fonts/<name>.woff2`. */
  readonly pageFonts?: () => PageFonts;
  /** Where Chrome profiles are read and how Chrome is started (default: this machine). */
  readonly chrome?: ChromeEnv;
  /** Improves a cut prompt's task text. Absent: the excerpt stays. */
  readonly summarize?: Summarize;
  /**
   * The folder the summary helper runs in. `claude agents` lists the helper while it runs, so rows
   * and hook events with this `cwd` are dropped: no card, no history entry.
   */
  readonly helperCwd?: string;
  /** Reads the end of a turn: questions to the owner, a next step, or finished work. Absent: no turn is read. */
  readonly readTurnEnd?: ReadTurnEnd;
  /** Wait before the reader call, so a session that closes right after its `Stop` costs no call. Default 1000. 0: call at once. */
  readonly readDelayMs?: number;
  /** Decides if a rule answers a question. Its answers must have passed `checkDecision`. Absent: every question waits for the owner. */
  readonly decideAuto?: DecideAuto;
  /** Runs a function once after a time, and gives a function that cancels it. Default: a real timer. Only for the automatic answers. */
  readonly schedule?: GateDeps['schedule'];
  /** The automation rules for a session's `cwd`, and the rule files that wait for trust. */
  readonly readRules?: (cwd: string) => RuleScan;
  /** Trusts a rule file's bytes; saves only when the file's hash still equals `hash`. */
  readonly trustRules?: (path: string, hash: string) => boolean;
  /** Lists and changes the rule files for the `/auto-rules/*` routes. Absent: they answer 404. */
  readonly ruleAdmin?: RuleAdmin;
  /** The repository root of a `cwd`, for the automatic answer log. Default: the session's place. */
  readonly rootOf?: (cwd: string) => string;
}

/** How a held `/ask` ends. */
export type AskReply = { readonly answer: AskAnswer & { readonly rule?: AnswerRule } } | { readonly error: 'replaced' | 'herd unavailable' };

export interface RunningServer {
  readonly port: number;
  readonly stop: (reason?: StopReason) => Promise<void>;
  /** Applies an event as if a hook had posted it. */
  readonly emit: (event: HookEvent) => void;
}

const SETUP_EVERY_POLLS = 20;
/** How long after writing the service file a new service checks that it still owns it. */
const RACE_CHECK_MS = 300;
/** Days kept in the stats file: enough for a long streak, small enough to read at once. */
const KEEP_DAYS = 400;
const SETUP_PARTS: readonly (keyof SetupState)[] = ['extension', 'reporter', 'mod', 'legacy'];
const MAX_BODY = 1024 * 1024;
/** Session ids are UUIDs; the cap keeps the guides file small whatever a caller sends. */
const MAX_GUIDE_ID = 128;
/** A task note is a short line; longer text is cut. */
const MAX_NOTE = 200;
/** Least time between two git runs for one session. */
const GIT_EVERY_MS = 60_000;
/** Client messages are small (hello, answer). Larger frames close that client. */
const MAX_CLIENT_MESSAGE = 64 * 1024;
/** How long the page keeps a session's list of rule files that wait for trust. */
const UNTRUSTED_REFRESH_MS = 5_000;

/** What a `permission.mjs` that can answer a dialog sends. An older one could not print the answer, so it must not be counted. */
const DIALOG_ANSWER = 'dialog-answer';

const UNDO_STATUS = { waiting: 204, unknown: 404, already: 409 } as const;

const realSchedule: GateDeps['schedule'] = (ms, run) => {
  const timer = setTimeout(run, ms);
  return () => {
    clearTimeout(timer);
  };
};

/** Aborted when the hook or script that waits for `res` went away. */
function goneSignal(res: ServerResponse): AbortSignal {
  const gone = new AbortController();
  res.on('close', () => {
    gone.abort();
  });
  return gone.signal;
}

/** The nonce that a reply is signed for. */
function nonceOf(req: IncomingMessage): string | undefined {
  const nonce = req.headers['x-herd-nonce'];
  return typeof nonce === 'string' && nonce !== '' ? nonce : undefined;
}

/** No idle check for so long: the computer slept. The checks run every 5 s at most. */
const SLEPT_MS = 60_000;

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => {
      body += chunk;
      if (body.length > MAX_BODY) req.destroy(new Error('body too large'));
    });
    req.on('end', () => {
      resolve(body);
    });
    req.on('error', reject);
  });
}

/** Path of a request URL, or null when it does not parse (for example `//`). */
function routeOf(url: string | undefined): string | null {
  try {
    return new URL(url ?? '/', 'http://x').pathname;
  } catch {
    return null;
  }
}

function parseJson(text: string): unknown {
  try {
    const json: unknown = JSON.parse(text);
    return json;
  } catch {
    return null;
  }
}

function parseTaskState(value: unknown): TaskState | null {
  return TASK_STATES.find((state) => state === value) ?? null;
}

function send(res: ServerResponse, status: number, body?: object): void {
  if (body === undefined) {
    res.writeHead(status).end();
    return;
  }
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

/** Starts the herd service: HTTP for hooks, WebSocket for clients (spec 5.1). */
export async function startServer(options: ServerOptions): Promise<RunningServer> {
  const now = options.now ?? Date.now;
  const log = options.log ?? (() => undefined);
  const token = randomBytes(32).toString('hex');
  const tokenBytes = Buffer.from(token);
  const answerKey = randomBytes(32).toString('hex');
  // Signs page tickets. New per start and never written to disk.
  const pageKey = randomBytes(32).toString('hex');
  const pageTemplate = options.pageTemplate?.();
  // Hashes the template's inline blocks now, before the service listens: a template without them stops the start.
  if (pageTemplate !== undefined) shellPolicy(pageTemplate, 0);
  const pageFonts: PageFonts = options.pageFonts?.() ?? { css: '', files: {} };
  const places = new Map<string, Place>();
  const resolve = (cwd: string): Place => {
    const known = places.get(cwd);
    if (known !== undefined) return known;
    const place = resolvePlace(cwd, options.gitRun);
    places.set(cwd, place);
    return place;
  };

  let state: HerdState = EMPTY_HERD;
  // Per-day numbers for the streak (spec 5.1, 6.5). Today's entry follows state.today.
  const stored = loadStats(options.home, log);
  let days: Record<DayKey, DayStats> = stored.days;
  // Today goes on from what is already stored: a restart (idle stop, upgrade, crash) must not reset it.
  const startDay = dayKey(now());
  const storedToday = days[startDay];
  if (storedToday !== undefined) state = { ...state, today: { ...storedToday, day: startDay } };
  // The history list survives restarts too (spec 5.1).
  const storedHistory = loadHistory(options.home, log);
  state = { ...state, history: storedHistory.history };
  // claude.ai page links survive a restart: session id to link, 30 days (spec: links survive restart).
  const storedLinks = loadMonitorLinks(options.home, now(), log);
  let links: MonitorLinks = storedLinks.links;
  // The history file keeps no page link: an idle session gets its stored one back here.
  state = {
    ...state,
    history: state.history.map((h) => {
      const link = links[h.id];
      if (link === undefined || h.kind !== 'session' || h.monitorUrl !== undefined) return h;
      return { ...h, monitorUrl: link.url };
    }),
  };
  const rememberLink = (sessionId: string, url: string): void => {
    links = freshLinks({ ...links, [sessionId]: { url, savedAt: now() } }, now());
    if (!storedLinks.writable) return;
    try {
      saveMonitorLinks(options.home, links);
    } catch (error) {
      log(`could not write the monitor links file: ${String(error)}`);
    }
  };
  /** A session that reports with no page link gets its stored one, through the same apply as a fresh link. */
  const withStoredLinks = (next: HerdState): HerdState => {
    let out = next;
    for (const [sessionId, agent] of Object.entries(next.agents)) {
      const link = links[sessionId];
      if (link === undefined || agent.kind !== 'session' || agent.monitorUrl !== undefined) continue;
      out = applyMonitorLink(out, sessionId, link.url) ?? out;
    }
    return out;
  };
  // Sessions that know how to report tasks (`Agent.taskGuide`) survive a restart too, 30 days. The note may also come
  // before the session's first event, so a guide is kept for an id Herd does not track yet.
  const storedGuides = loadTaskGuides(options.home, now(), log);
  let guides: TaskGuides = storedGuides.guides;
  const saveGuides = (): void => {
    if (!storedGuides.writable) return;
    try {
      saveTaskGuides(options.home, guides);
    } catch (error) {
      log(`could not write the task guides file: ${String(error)}`);
    }
  };
  const rememberGuide = (sessionId: string): void => {
    guides = freshGuides({ ...guides, [sessionId]: now() }, now());
    saveGuides();
  };
  /** Stored guides go onto the sessions that lack them; a guide the state gained (`/herd:monitor` typed) is stored. */
  const withStoredGuides = (next: HerdState): HerdState => {
    let out = next;
    let learned = false;
    for (const agent of [...Object.values(next.agents), ...next.history]) {
      if (agent.kind !== 'session') continue;
      if (guides[agent.id] !== undefined) {
        if (agent.taskGuide === undefined) out = applyTaskGuide(out, agent.id);
      } else if (agent.taskGuide === true) {
        guides = { ...guides, [agent.id]: now() };
        learned = true;
      }
    }
    if (learned) {
      guides = freshGuides(guides, now());
      saveGuides();
    }
    return out;
  };
  state = withStoredGuides(state);
  let historyTimer: ReturnType<typeof setTimeout> | undefined;
  const writeHistory = (): void => {
    historyTimer = undefined;
    if (!storedHistory.writable) return;
    try {
      saveHistory(options.home, state.history);
    } catch (error) {
      log(`could not write the history file: ${String(error)}`);
    }
  };
  let statsTimer: ReturnType<typeof setTimeout> | undefined;
  const recordToday = (): void => {
    const { day, ...today } = state.today;
    if (day === '') return;
    const merged: Record<DayKey, DayStats> = { ...days, [day]: today };
    const keep = new Set(Object.keys(merged).sort().slice(-KEEP_DAYS));
    days = Object.fromEntries(Object.entries(merged).filter(([k]) => keep.has(k)));
    broadcast({ type: 'stats', days });
    clearTimeout(statsTimer);
    statsTimer = setTimeout(() => {
      if (!stored.writable) return;
      try {
        saveStats(options.home, days);
      } catch (error) {
        log(`could not write the stats file: ${String(error)}`);
      }
    }, options.statsDebounceMs ?? 2_000);
  };
  // How often skills, subagents and MCP servers were used, for the context catalog (M5).
  const storedUsage = loadUsage(options.home, log);
  let usage: UsageDays = storedUsage.days;
  let usageTimer: ReturnType<typeof setTimeout> | undefined;
  const writeUsage = (): void => {
    usageTimer = undefined;
    if (!storedUsage.writable) return;
    try {
      saveUsage(options.home, usage);
    } catch (error) {
      log(`could not write the usage file: ${String(error)}`);
    }
  };
  const countUsage = (event: HookEvent): void => {
    if (event.event !== 'PreToolUse') return;
    const key = usageKeyOf(event.toolName, event.toolInput);
    if (key === null) return;
    usage = addUsage(usage, dayKey(now()), key);
    clearTimeout(usageTimer);
    usageTimer = setTimeout(writeUsage, options.statsDebounceMs ?? 2_000);
  };
  let setup: SetupState | null = null;
  const clients = new Map<WebSocket, ClientRole>();
  /** Open permission prompts, answered by a view only. */
  const pending = new Map<string, { readonly finish: (behavior: Behavior | undefined) => void }>();
  /** The held `/ask` per session. `finish` ends it with the reply body and closes the card. */
  const asks = new Map<string, { readonly id: string; readonly finish: (reply: AskReply) => void }>();
  let lastBusyAt = now();
  let polls = 0;
  let lastPollError = '';

  // Decided once the `::1` bind is known: `localhost` may resolve to `::1`.
  let pageHost: PageHost = '127.0.0.1';
  const pagesOf = (from: HerdState): Pages => {
    const ids = [...Object.values(from.agents), ...from.history].filter((a) => a.kind === 'session' && SESSION_ID.test(a.id)).map((a) => a.id);
    return Object.fromEntries(ids.map((id) => [id, pageUrl(port, id, pageTicket(pageKey, id), pageHost)]));
  };

  const broadcast = (message: ServerMessage): void => {
    const text = JSON.stringify(message);
    for (const ws of clients.keys()) ws.send(text);
  };
  const chromeOpener = createChromeOpener(options.chrome ?? defaultChromeEnv(), options.home, log);
  // Read on demand (a client or page connects, an open or set arrives); state and page messages carry the last read.
  let chrome: ChromeInfo = { profiles: [] };
  let chromeRead = false;
  const refreshChrome = (): ChromeInfo => {
    chrome = chromeOpener.info();
    chromeRead = true;
    return chrome;
  };
  /** The last read, read once if nothing has read it yet. Polls (`GET /snapshot`) use this. */
  const cachedChrome = (): ChromeInfo => (chromeRead ? chrome : refreshChrome());
  /** Sends the new Chrome default to every client; `update` would skip it, the herd state did not change. Pages have no picker. */
  const announceChrome = (next: ChromeInfo = chromeOpener.info()): void => {
    chrome = next;
    chromeRead = true;
    broadcast({ type: 'state', state, pages: pagesOf(state), chrome });
  };
  /** Never rejects: an unexpected throw is logged and answered with ok false. */
  const openPage = (sessionId: string, choice: OpenChoice): Promise<OpenPageResult> =>
    tryOpenPage(sessionId, choice).catch((error: unknown) => {
      log(`open-page failed: ${String(error)}`);
      return { type: 'open-page-result', sessionId, ok: false, message: 'could not open Chrome' };
    });
  const tryOpenPage = async (sessionId: string, choice: OpenChoice): Promise<OpenPageResult> => {
    const { outcome, changedDefault } = await chromeOpener.open(state, sessionId, choice);
    // A profile added or removed since the last read: the picker gets the new list with the refusal.
    const fresh = chromeOpener.info();
    if (changedDefault || JSON.stringify(fresh) !== JSON.stringify(chrome)) announceChrome(fresh);
    return outcome.ok ? { type: 'open-page-result', sessionId, ok: true } : { type: 'open-page-result', sessionId, ok: false, message: outcome.message };
  };
  const setChromeProfile = (profile: string | null): void => {
    if (chromeOpener.setDefault(profile)) announceChrome();
  };
  // Pages are pushed at every step, and a rule scan asks git for the root: the page list is read at most every few seconds.
  const untrustedSeen = new Map<string, { readonly at: number; readonly files: readonly UntrustedFile[] }>();
  const untrustedFor = (cwd: string): readonly UntrustedFile[] => {
    const readRules = options.readRules;
    if (readRules === undefined) return [];
    // The wall clock, not the service clock: a test's fixed clock must not keep a list forever.
    const nowMs = Date.now();
    // Old entries go, so the map does not grow with every cwd a session ever had.
    for (const [key, entry] of untrustedSeen) if (nowMs - entry.at >= UNTRUSTED_REFRESH_MS) untrustedSeen.delete(key);
    const seen = untrustedSeen.get(cwd);
    if (seen !== undefined) return seen.files;
    let files: readonly UntrustedFile[] = [];
    try {
      files = readRules(cwd).untrusted;
    } catch {
      log('automation rules could not be read');
    }
    untrustedSeen.set(cwd, { at: nowMs, files });
    return files;
  };
  /** The rule files as they are now. Undefined when they cannot be read. */
  const viewOfRules = (cwd: string): AutoRulesView | undefined => {
    try {
      return options.ruleAdmin?.list(cwd) ?? undefined;
    } catch (error) {
      log(`automation rules could not be listed (${errorCode(error)})`);
      return undefined;
    }
  };
  const pages = createPageClients({
    message: (sessionId) => pageMessage(state, sessionId, now(), untrustedFor),
    askAnswer: (sessionId, askId, raw) => {
      const held = asks.get(sessionId);
      const ask = state.agents[sessionId]?.ask;
      if (held?.id !== askId || ask?.id !== askId) return;
      // Checked against the spec the service stored, never one the page sends.
      const answer = parseAskAnswer(raw, ask.spec);
      if (answer === null) return;
      auto.pageAnswered(sessionId, askId);
      held.finish({ answer });
    },
    trustRules: (sessionId, file, hash) => {
      const session = state.agents[sessionId] ?? state.history.find((h) => h.id === sessionId);
      const cwd = session?.cwd;
      const readRules = options.readRules;
      const trust = options.trustRules;
      if (cwd === undefined || readRules === undefined || trust === undefined) return;
      // Only a file this session's own scan lists: a page cannot name another repository's file.
      let listed: boolean;
      try {
        listed = readRules(cwd).untrusted.some((f) => f.path === file);
      } catch {
        log('automation rules could not be read');
        listed = false;
      }
      if (listed && trust(file, hash)) auto.rulesChanged(viewOfRules(cwd));
      // Trusted or refused, the page draws again: its Trust button is enabled again and the list is fresh.
      untrustedSeen.delete(cwd);
      pages.push(sessionId);
    },
    autoHold: (sessionId, waitId) => {
      auto.hold(sessionId, waitId);
    },
    autoUndo: (sessionId, { answerId, text }) => {
      auto.undo(sessionId, answerId, text);
    },
    autoClose: (sessionId, answerId) => {
      auto.close(sessionId, answerId);
    },
    autoSensitivity: (sessionId, { itemId, sensitivity }) => {
      auto.setSensitivity(sessionId, itemId, sensitivity);
    },
    turnReply: (sessionId, reply) => {
      auto.reply(sessionId, reply);
    },
    turnDismiss: (sessionId, turn) => {
      auto.dismiss(sessionId, turn);
    },
  });
  const pageShell = (sessionId: string): string => {
    if (pageTemplate === undefined) return fallbackShell(sessionId);
    const session = state.agents[sessionId] ?? state.history.find((h) => h.id === sessionId);
    if (session === undefined) return buildShell(pageTemplate, sessionId, 'Herd monitor', '');
    return buildShell(pageTemplate, sessionId, session.name === '' ? 'Herd monitor' : session.name, projectLine(session));
  };
  const pageAccess = (): PageAccess => ({
    port,
    pageKey,
    pageAsset: options.pageAsset ?? (() => '// no page bundle'),
    shell: pageShell,
    shellPolicy: pageTemplate === undefined ? fallbackPolicy(port) : shellPolicy(pageTemplate, port),
    fonts: pageFonts,
  });
  const isKnown = (sessionId: string): boolean => state.agents[sessionId] !== undefined || state.history.some((h) => h.id === sessionId);
  const update = (change: HerdState): void => {
    if (change === state) return;
    const next = withStoredGuides(withStoredLinks(change));
    const todayChanged = next.today !== state.today;
    const historyChanged = next.history !== state.history;
    state = next;
    if (todayChanged) recordToday();
    if (historyChanged) {
      clearTimeout(historyTimer);
      historyTimer = setTimeout(writeHistory, options.statsDebounceMs ?? 2_000);
    }
    broadcast({ type: 'state', state, pages: pagesOf(state), chrome });
    pages.push();
    for (const sessionId of [...gitRanAt.keys()]) {
      if (state.agents[sessionId] === undefined) gitRanAt.delete(sessionId);
    }
    for (const sessionId of [...newestPrompt.keys()]) {
      if (!isKnown(sessionId)) newestPrompt.delete(sessionId);
    }
    for (const sessionId of [...promptSeen]) {
      if (!isKnown(sessionId)) promptSeen.delete(sessionId);
    }
    // A session that left (ended, pruned) cannot be answered any more: let its held ask go.
    for (const [sessionId, held] of [...asks]) {
      if (state.agents[sessionId] === undefined) held.finish({ error: 'herd unavailable' });
    }
  };
  /** When git last ran for each running session. */
  const gitRanAt = new Map<string, number>();
  const runCommits = (sessionId: string): void => {
    const agent = state.agents[sessionId];
    if (agent === undefined) return;
    gitRanAt.set(sessionId, now());
    const commits = countBranchCommits(agent.place.path, options.gitRun);
    if (commits !== null) update(applyCommits(state, sessionId, commits));
  };
  const refreshCommits = (sessionId: string, stepBefore: string | undefined): void => {
    const agent = state.agents[sessionId];
    if (agent === undefined || agent.currentStep === stepBefore) return;
    const last = gitRanAt.get(sessionId);
    if (last !== undefined && now() - last < GIT_EVERY_MS) return;
    runCommits(sessionId);
  };
  /** The number of each session's newest prompt. A summary applies only while its number is the newest. */
  const newestPrompt = new Map<string, number>();
  /**
   * Sessions whose own prompt this service run has seen. The loop count lives in memory only, so a session the service
   * met after a restart or a prune has an unknown count: no rule answers it until its next prompt.
   */
  const promptSeen = new Set<string>();
  let promptCount = 0;
  /** Aborted on stop: a running summary helper is killed with the service. */
  const summaries = new AbortController();
  const summarizePrompt = async (sessionId: string, number: number, prompt: string): Promise<void> => {
    const summarize = options.summarize;
    if (summarize === undefined) return;
    try {
      const summary = await summarize(prompt, summaries.signal);
      if (summary instanceof Error) {
        log(`prompt summary failed: ${summary.message}`);
        return;
      }
      if (stopped !== undefined || newestPrompt.get(sessionId) !== number) return;
      update(applyTaskSummary(state, sessionId, summary));
    } catch (error) {
      log(`prompt summary failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  /** Reader calls that wait for their delay. Cleared on stop. */
  const readTimers = new Set<NodeJS.Timeout>();
  /** True while the session still has the stamp of this `Stop`, has no open ask, and did not close or fail. */
  const stillStopped = (sessionId: string, stoppedAt: number): boolean => {
    const session = state.agents[sessionId] ?? state.history.find((h) => h.id === sessionId);
    return session !== undefined && session.stoppedAt === stoppedAt && session.ask === undefined && session.failReason === undefined && session.closedAt === undefined;
  };
  /** The rows of the session's task list, for the reader. A row from the history file has no title until its session is rebuilt. */
  const taskRows = (sessionId: string): TurnEnd['tasks'] => {
    const session = state.agents[sessionId] ?? state.history.find((h) => h.id === sessionId);
    return (session?.taskList ?? []).flatMap(({ subject, state: taskState }) => (subject === undefined ? [] : [{ title: subject, state: taskState }]));
  };
  /** Reads the turn's last message. A card brings the session back as Needs you. Never logs the message or the card. */
  const readTurn = async (read: ReadTurnEnd, sessionId: string, stoppedAt: number, message: string): Promise<void> => {
    try {
      const card = await read({ message, tasks: taskRows(sessionId) }, summaries.signal);
      if (card instanceof Error) {
        log(`turn-end check failed: ${card.message}`);
        return;
      }
      if (card === null || stopped !== undefined) return;
      // A next step is no question: the owner's next prompt does not answer one.
      if (card.kind === 'questions') auto.turnAsks(sessionId, stoppedAt);
      update(applyTurnCard(state, sessionId, card, stoppedAt));
    } catch (error) {
      log(`turn-end check failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  /** `/auto` and dialog responses that wait for a rule. `stop()` answers them `{}`. */
  const autoWaits = new Set<ServerResponse>();
  /** After a main session's `Stop`: waits, checks again, and reads the turn off the hook path. */
  const checkTurnEnd = (sessionId: string, stoppedAt: number, message: string | undefined): void => {
    const read = options.readTurnEnd;
    if (read === undefined || auto.claims(sessionId, stoppedAt) || message === undefined || message.trim() === '' || !stillStopped(sessionId, stoppedAt)) return;
    const delay = options.readDelayMs ?? 1_000;
    if (delay <= 0) {
      void readTurn(read, sessionId, stoppedAt, message);
      return;
    }
    const timer = setTimeout(() => {
      readTimers.delete(timer);
      if (stillStopped(sessionId, stoppedAt)) void readTurn(read, sessionId, stoppedAt, message);
    }, delay);
    readTimers.add(timer);
  };
  /** Each session's transcript while it has a running shell job: where the last read stopped. */
  const transcripts = new Map<string, ReadPoint & { readonly path: string }>();
  /** Sessions whose transcript read failed: logged once. */
  const transcriptErrors = new Set<string>();
  const hasRunningJob = (sessionId: string): boolean => state.agents[sessionId]?.shellJobs?.some((job) => job.state === 'running') ?? false;
  /**
   * Starts the tail at the transcript's current end. Hooks run before the tool does, so the job's result line
   * comes after this point. A file that cannot be read yet is read from the start.
   */
  const watchTranscript = (sessionId: string, transcriptPath: string): void => {
    if (transcripts.get(sessionId)?.path === transcriptPath || !hasRunningJob(sessionId)) return;
    let offset = 0;
    try {
      offset = statSync(transcriptPath).size;
    } catch {
      // Read from the start once the file is there.
    }
    transcripts.set(sessionId, { path: transcriptPath, offset, rest: '' });
  };
  /** Reads new transcript lines of sessions with a running shell job and applies job ids and ends. */
  const tailTranscripts = async (): Promise<void> => {
    for (const [sessionId, point] of [...transcripts]) {
      if (!hasRunningJob(sessionId)) {
        transcripts.delete(sessionId);
        transcriptErrors.delete(sessionId);
        continue;
      }
      const read = await readNewLines(point.path, point);
      if (stopped !== undefined) return;
      if (read instanceof Error) {
        if (!transcriptErrors.has(sessionId)) log(`could not read the transcript of ${sessionId}: ${read.message}`);
        transcriptErrors.add(sessionId);
        continue;
      }
      transcriptErrors.delete(sessionId);
      transcripts.set(sessionId, { path: point.path, offset: read.offset, rest: read.rest });
      let next = state;
      for (const fact of read.lines.flatMap(parseTranscriptLine)) {
        if (fact.kind === 'job-id') next = applyShellJobId(next, sessionId, fact.toolUseId, fact.jobId);
        else if (fact.kind === 'job-end') next = applyShellJobEnd(next, sessionId, fact.jobId, fact, now());
      }
      update(next);
    }
  };
  /** Sessions whose picture was rebuilt from the transcript in this service run: at most once each. */
  const rebuilt = new Set<string>();
  /** Rebuilds the session's picture from its transcript, off the hook path. Live events that came meanwhile win. */
  const rebuildPicture = async (sessionId: string, transcriptPath: string): Promise<void> => {
    let size = 0;
    try {
      size = statSync(transcriptPath).size;
    } catch (error) {
      // A new session's transcript may not exist yet at `SessionStart`: nothing to rebuild. The rebuild reports other errors.
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return;
    }
    const picture = await rebuildFromTranscript(transcriptPath);
    if (stopped !== undefined) return;
    if (picture instanceof Error) {
      log(`could not rebuild the task picture of ${sessionId}: ${picture.message}`);
      return;
    }
    update(applyRebuild(state, sessionId, picture, now()));
    // A rebuilt job that still runs ends through the tail. It starts where the rebuild started; reading a line twice changes nothing.
    if (hasRunningJob(sessionId) && !transcripts.has(sessionId)) transcripts.set(sessionId, { path: transcriptPath, offset: size, rest: '' });
  };
  /**
   * Applies a hook event at `at` (default: now). Gives that time, or undefined when the event was dropped (the
   * helper's own).
   */
  const emit = (given: HookEvent, at: number = now()): number | undefined => {
    if (options.helperCwd !== undefined && given.cwd === options.helperCwd) return undefined;
    const event = auto.received(given, at, applyEvent);
    if (event !== null) applyEvent(event, at);
    return at;
  };
  const applyEvent = (event: HookEvent, at: number): void => {
    auto.onEvent(event, at);
    countUsage(event);
    // The turn's last commits: count them before the session moves to history, past the throttle.
    if (event.event === 'Stop' || event.event === 'StopFailure') runCommits(event.sessionId);
    const stepBefore = state.agents[event.sessionId]?.currentStep;
    // Checked before the event: the event's own job, call or task must not hide a missing picture.
    const transcriptPath = event.agentId === undefined ? event.transcriptPath : undefined;
    const rebuild = transcriptPath !== undefined && !rebuilt.has(event.sessionId) && pictureMissing(state, event.sessionId);
    // One time for the event: a main session's `Stop` stamps the session with it, and the card of the turn needs that stamp.
    update(applyHookEvent(state, event, at, resolve));
    // Only a running session: one the event left in history (a stray PostToolUse after a restart) waits for its next turn.
    if (rebuild && state.agents[event.sessionId] !== undefined) {
      rebuilt.add(event.sessionId);
      rebuildPicture(event.sessionId, transcriptPath).catch((error: unknown) => {
        log(`could not rebuild the task picture of ${event.sessionId}: ${String(error)}`);
      });
    }
    // Shell jobs belong to the main session: a subagent's events do not move the tail.
    if (event.agentId === undefined && event.transcriptPath !== undefined) watchTranscript(event.sessionId, event.transcriptPath);
    refreshCommits(event.sessionId, stepBefore);
    if (isOwnerPrompt(event) && isKnown(event.sessionId)) promptSeen.add(event.sessionId);
    if (event.event === 'UserPromptSubmit' && event.agentId === undefined && event.byHerd !== true && event.prompt !== undefined && isKnown(event.sessionId)) {
      promptCount += 1;
      newestPrompt.set(event.sessionId, promptCount);
      if (promptExcerpt(event.prompt).cut) void summarizePrompt(event.sessionId, promptCount, event.prompt);
    }
    if (event.event === 'Stop' && event.agentId === undefined) checkTurnEnd(event.sessionId, at, event.lastAssistantMessage);
  };

  /** The rules in scope for `cwd`. A read that throws gives none: the question waits for the owner. */
  const rulesFor = (cwd: string): readonly ScopedRule[] => {
    try {
      return options.readRules?.(cwd).rules ?? [];
    } catch {
      log('automation rules could not be read');
      return [];
    }
  };
  /**
   * True while the session has had fewer than `AUTO_LOOP_CAP` automatic answers since the user's last prompt, and this
   * service run saw that prompt (else the count is unknown: fail closed).
   */
  const belowLoopCap = (sessionId: string, onTheWay: number): boolean => {
    if (!promptSeen.has(sessionId)) return false;
    const session = state.agents[sessionId] ?? state.history.find((h) => h.id === sessionId);
    return (session?.autoSincePrompt ?? 0) + onTheWay < AUTO_LOOP_CAP;
  };
  const { ruleAdmin } = options;
  const auto = createAutoAnswers({
    decide: options.decideAuto,
    rulesFor,
    belowCap: belowLoopCap,
    replied: (sessionId, at) => {
      applyEvent({ event: 'UserPromptSubmit', sessionId, cwd: state.agents[sessionId]?.cwd ?? '' }, at);
    },
    ownerPrompted: (sessionId) => {
      if (isKnown(sessionId)) promptSeen.add(sessionId);
    },
    now,
    schedule: options.schedule ?? realSchedule,
    state: () => state,
    update,
    record: (sessionId, cwd, { at, ruleId, scope, kind }, event) => {
      try {
        appendAutoLog(options.home, { at, sessionId, root: options.rootOf?.(cwd) ?? resolve(cwd).place.path, ruleId, scope, kind, event });
      } catch (error) {
        log(`could not write the automatic answer log: ${String(error)}`);
      }
    },
    log,
    applyStop: (event, at = now()) => emit(event, at) !== undefined && stillStopped(event.sessionId, at),
    stillStopped,
    checkTurnEnd,
    pausedSessions: loadUndoPauses(options.home, log),
    savePaused: (sessionId, isOn) => {
      try {
        saveUndoPause(options.home, sessionId, isOn, log);
      } catch (error) {
        log(`could not write the undo pauses file: ${String(error)}`);
      }
    },
    ruleAdmin: ruleAdmin === undefined ? undefined : { list: (cwd) => ruleAdmin.list(cwd), change: (request) => rulesWritten(ruleAdmin.change(request)) },
    ruleRootOf: (cwd) => ruleRoot(cwd, options.gitRun),
    home: options.home,
  });

  const authorized = (req: IncomingMessage): boolean => {
    const header = req.headers['x-herd-token'];
    let fromQuery = '';
    try {
      fromQuery = new URL(req.url ?? '/', 'http://x').searchParams.get('token') ?? '';
    } catch {
      // A path like `//` is not a valid URL: no token.
    }
    const given = Buffer.from(typeof header === 'string' ? header : fromQuery);
    return given.length === tokenBytes.length && timingSafeEqual(given, tokenBytes);
  };

  /** A change or trust that wrote files renews what the session pages hold. */
  const rulesWritten = (answer: AutoChangeAnswer | null): AutoChangeAnswer | null => {
    // After `partial-write` some files may hold their new bytes. The whole map goes: it is keyed by session `cwd`.
    if (answer !== null && (answer.ok || answer.code === 'partial-write')) {
      untrustedSeen.clear();
      auto.rulesChanged(answer.view);
      pages.push();
    }
    return answer;
  };
  /** Answers one `/auto-rules/*` route: 404 with no admin, 400 for a bad body or a `cwd` that is no folder. */
  const serveRules = <T>(res: ServerResponse, route: string, request: T | null, run: (admin: RuleAdmin, request: T) => object | null): void => {
    const admin = options.ruleAdmin;
    if (admin === undefined) {
      send(res, 404);
      return;
    }
    if (request === null) {
      send(res, 400);
      return;
    }
    let answer: object | null;
    try {
      answer = run(admin, request);
    } catch (error) {
      // Never the error's text: it can quote a rule file.
      log(`request failed: ${route} (${errorCode(error)})`);
      send(res, 500);
      return;
    }
    if (answer === null) send(res, 400);
    else send(res, 200, answer);
  };

  const viewConnected = (): boolean => [...clients.values()].includes('view');

  /** Stop only background sessions (spec 6.4, spike S8). */
  const stopSession = async (ws: WebSocket, sessionId: string): Promise<void> => {
    const reply = (ok: boolean, message?: string): void => {
      ws.send(JSON.stringify((message === undefined ? { type: 'stopped', sessionId, ok } : { type: 'stopped', sessionId, ok, message }) satisfies ServerMessage));
    };
    if (state.kinds[sessionId] !== 'background') {
      reply(false, 'Only background sessions can be stopped from Herd.');
      return;
    }
    try {
      await options.exec('claude', ['stop', sessionId]);
      reply(true);
    } catch (error) {
      reply(false, error instanceof Error ? error.message : String(error));
    }
  };

  const waitForAnswer = (event: HookEvent & { event: 'PermissionRequest' }, detail: string, gone: Promise<void>): Promise<Behavior | undefined> => {
    if (!viewConnected()) return Promise.resolve(undefined);
    const requestId = randomBytes(8).toString('hex');
    return new Promise((done) => {
      const timer = setTimeout(() => {
        finish(undefined);
      }, options.permissionWaitMs);
      // However it ends (answered, timed out, the hook went away, service stop), every view drops it.
      const finish = (behavior: Behavior | undefined): void => {
        clearTimeout(timer);
        pending.delete(requestId);
        broadcast({ type: 'permission-cancel', requestId });
        done(behavior);
      };
      const question = `Allow ${summarizeTool(event.toolName, event.toolInput)}?`;
      pending.set(requestId, { finish });
      // The hook process went away (the user answered in the session).
      void gone.then(() => {
        if (pending.has(requestId)) finish(undefined);
      });
      broadcast({ type: 'permission', requestId, sessionId: event.sessionId, question, detail });
    });
  };

  /** Sends the whole answer, or the rest of one whose headers are out. */
  const endHeld = (res: ServerResponse, body: object): void => {
    if (res.writableEnded) return;
    if (res.headersSent) res.end(JSON.stringify(body));
    else send(res, 200, body);
  };
  /**
   * Answers `res` with what `reply` gives, unless `stop()` or a closed connection was first. The headers go out when a
   * gate opens: the script waits minutes only for a service that showed that it is there.
   */
  const holdForRule = async (res: ServerResponse, reply: (gone: AbortSignal, opened: () => void) => Promise<object>): Promise<void> => {
    autoWaits.add(res);
    try {
      const opened = (): void => {
        res.writeHead(200, { 'content-type': 'application/json' }).flushHeaders();
      };
      endHeld(res, await reply(goneSignal(res), opened));
    } finally {
      autoWaits.delete(res);
    }
  };

  const http = createServer((req, res) => {
    void (async () => {
      const route = routeOf(req.url);
      // Page routes carry a page ticket or cookie, not the token; every other route needs the token.
      if (route?.startsWith('/m/') === true) {
        servePage(req, res, route, pageAccess());
        return;
      }
      if (!authorized(req)) {
        send(res, 401);
        return;
      }
      if (route === null) {
        send(res, 404);
        return;
      }
      if (req.method === 'GET' && route === '/snapshot') {
        // For pull clients such as the mod, which has no WebSocket (M4).
        send(res, 200, { protocol: PROTOCOL_VERSION, state, setup, days, pages: pagesOf(state), chrome: cachedChrome() });
        return;
      }
      if (req.method === 'GET' && route === '/usage') {
        send(res, 200, { protocol: PROTOCOL_VERSION, days: usage });
        return;
      }
      if (req.method === 'GET' && route === '/health') {
        const challenge = req.headers['x-herd-challenge'];
        const proof = typeof challenge === 'string' && challenge !== '' ? { proof: proveChallenge(answerKey, challenge) } : {};
        send(res, 200, { protocol: PROTOCOL_VERSION, pid: process.pid, version: options.pluginVersion ?? HERD_PLUGIN_VERSION, ...proof });
        return;
      }
      if (req.method !== 'POST') {
        send(res, 404);
        return;
      }
      const body = await readBody(req).catch(() => '');
      if (route === '/hook') {
        const event = parseHookEvent(parseJson(body));
        if (event !== null) emit(event);
        const nonce = nonceOf(req);
        const note = event?.event === 'PreToolUse' && event.agentId === undefined && nonce !== undefined ? auto.takeNote(event.sessionId) : undefined;
        if (note === undefined || nonce === undefined) send(res, 204);
        else send(res, 200, { note, sig: signNote(answerKey, nonce, note) });
        return;
      }
      if (route === '/auto-note') {
        // answered.mjs: the question dialog closed, whoever answered it.
        const raw = parseJson(body);
        const sessionId = isRecord(raw) ? raw['sessionId'] : undefined;
        const toolUseId = isRecord(raw) ? raw['toolUseId'] : undefined;
        const nonce = nonceOf(req);
        if (typeof sessionId !== 'string' || sessionId === '' || nonce === undefined) {
          send(res, 400);
          return;
        }
        auto.dialogClosed(sessionId, typeof toolUseId === 'string' ? toolUseId : undefined);
        const note = auto.takeNote(sessionId);
        send(res, 200, note === undefined ? {} : { note, sig: signNote(answerKey, nonce, note) });
        return;
      }
      if (route === '/monitor') {
        const raw = parseJson(body);
        const sessionId = isRecord(raw) ? raw['sessionId'] : undefined;
        const url = isRecord(raw) ? raw['url'] : undefined;
        if (typeof sessionId !== 'string' || sessionId === '' || typeof url !== 'string' || !isMonitorUrl(url)) {
          send(res, 400);
          return;
        }
        const next = applyMonitorLink(state, sessionId, url);
        if (next === null) {
          send(res, 404);
          return;
        }
        update(next);
        rememberLink(sessionId, url);
        send(res, 204);
        return;
      }
      if (route === '/task-guide') {
        // session-note.mjs sent this session its start note. It may run before the session's first event: 204 either way.
        const raw = parseJson(body);
        const sessionId = isRecord(raw) ? raw['sessionId'] : undefined;
        if (typeof sessionId !== 'string' || sessionId === '' || sessionId.length > MAX_GUIDE_ID) {
          send(res, 400);
          return;
        }
        rememberGuide(sessionId);
        update(applyTaskGuide(state, sessionId));
        send(res, 204);
        return;
      }
      if (route === '/task-state') {
        const raw = parseJson(body);
        const sessionId = isRecord(raw) ? raw['sessionId'] : undefined;
        const taskId = isRecord(raw) ? raw['taskId'] : undefined;
        const taskState = isRecord(raw) ? parseTaskState(raw['state']) : null;
        const note = isRecord(raw) ? raw['note'] : undefined;
        if (typeof sessionId !== 'string' || sessionId === '' || typeof taskId !== 'string' || taskId === '' || taskState === null || (note !== undefined && typeof note !== 'string')) {
          send(res, 400);
          return;
        }
        const next = applyTaskReport(state, sessionId, taskId, taskState, note?.slice(0, MAX_NOTE), now());
        if (next === null) {
          send(res, 404);
          return;
        }
        update(next);
        send(res, 204);
        return;
      }
      if (route === '/tasks') {
        const raw = parseJson(body);
        const sessionId = isRecord(raw) ? raw['sessionId'] : undefined;
        const items = isRecord(raw) ? parseTaskItems(raw['tasks']) : null;
        if (typeof sessionId !== 'string' || sessionId === '' || items === null) {
          send(res, 400);
          return;
        }
        const next = applyTaskItems(state, sessionId, items, now());
        if (next === 'unknown-session') {
          send(res, 404);
          return;
        }
        if (next === 'resend') {
          send(res, 409, { resend: true });
          return;
        }
        update(next);
        send(res, 204);
        return;
      }
      if (route === '/permission') {
        const raw = parseJson(body);
        const event = parseHookEvent(raw);
        const nonce = nonceOf(req);
        if (event?.event !== 'PermissionRequest' || nonce === undefined) {
          send(res, 200, {});
          return;
        }
        emit(event);
        const toolInput = isRecord(raw) ? raw['tool_input'] : undefined;
        // An Allow of a view does not close these dialogs. Only a rule answers them here, else the session's own dialog.
        if (isDialogTool(event.toolName)) {
          if (req.headers['x-herd-accepts'] !== DIALOG_ANSWER) {
            send(res, 200, {});
            return;
          }
          await holdForRule(res, async (gone, opened) => {
            const reply = await auto.dialog(event, toolInput, gone, opened);
            if (reply === null) return {};
            if (reply.decision === 'answer') return { ...reply, sig: signDialogAnswer(answerKey, nonce, reply.answers) };
            // The text itself stays here: the hook has the file.
            return { decision: reply.decision, sig: signPlanApproval(answerKey, nonce, reply.plan) };
          });
          return;
        }
        const detail = JSON.stringify(toolInput ?? {});
        const gone = new Promise<void>((done) => {
          res.on('close', () => {
            done();
          });
        });
        const behavior = await waitForAnswer(event, detail, gone);
        send(res, 200, behavior === undefined ? {} : { behavior, sig: signAnswer(answerKey, nonce, behavior) });
        return;
      }
      if (route === '/auto') {
        const event = parseHookEvent(parseJson(body));
        const nonce = nonceOf(req);
        if (event === null) {
          send(res, 200, {});
          return;
        }
        // Without a nonce no answer can be signed: the `Stop` is applied as `/hook` would.
        if (event.event !== 'Stop' || nonce === undefined) {
          emit(event);
          send(res, 200, {});
          return;
        }
        await holdForRule(res, async (gone, opened) => {
          const reply = await auto.chat(event, gone, opened);
          return reply === null ? {} : { decision: 'continue', ...reply, sig: signContinue(answerKey, nonce, reply.reason) };
        });
        return;
      }
      if (route === '/auto-hold') {
        const hold = parseAutoHold(parseJson(body));
        if (hold !== null) auto.hold(hold.sessionId, hold.waitId);
        send(res, hold === null ? 400 : 204);
        return;
      }
      if (route === '/auto-undo') {
        const undo = parseAutoUndo(parseJson(body));
        if (undo === null) {
          send(res, 400);
          return;
        }
        send(res, UNDO_STATUS[auto.undo(undo.sessionId, undo.answerId, undo.text)]);
        return;
      }
      if (route === '/auto-close') {
        const close = parseAutoClose(parseJson(body));
        if (close === null) send(res, 400);
        else send(res, auto.close(close.sessionId, close.answerId) ? 204 : 404);
        return;
      }
      if (route === '/auto-prompt') {
        // The mod of the session saw the owner send this prompt. Its hook, which comes next, does not say who sent it.
        const raw = parseJson(body);
        const { sessionId, text } = isRecord(raw) ? raw : {};
        if (typeof sessionId !== 'string' || sessionId === '' || typeof text !== 'string') {
          send(res, 400);
          return;
        }
        auto.typed(sessionId, text);
        send(res, 204);
        return;
      }
      if (route === '/auto-undo/next') {
        // The mod of the session asks for a prompt to submit. Without a nonce it could not check the text.
        const raw = parseJson(body);
        const sessionId = isRecord(raw) ? raw['sessionId'] : undefined;
        const { failed, done, pending, tells, kinds } = isRecord(raw) ? raw : {};
        const nonce = nonceOf(req);
        if (typeof sessionId !== 'string' || sessionId === '' || nonce === undefined) {
          send(res, 400);
          return;
        }
        const { undoable, prompt } = auto.nextPrompt(sessionId, {
          failed: typeof failed === 'string' ? failed : undefined,
          done: typeof done === 'string' ? done : undefined,
          pending: typeof pending === 'string' ? pending : undefined,
          tells: tells === true,
          takesReplies: Array.isArray(kinds) && kinds.includes('owner'),
        });
        if (prompt === null) send(res, 200, { undoable });
        else send(res, 200, { undoable, [prompt.kind]: { answerId: prompt.answerId, text: prompt.text }, sig: signPrompt(answerKey, nonce, sessionId, prompt) });
        return;
      }
      if (route === '/auto-rules/list') {
        serveRules(res, route, parseAutoListRequest(parseJson(body)), (admin, { cwd }) => admin.list(cwd));
        return;
      }
      if (route === '/auto-rules/change') {
        serveRules(res, route, parseAutoChangeRequest(parseJson(body)), (admin, request) => rulesWritten(admin.change(request)));
        return;
      }
      if (route === '/auto-rules/trust') {
        serveRules(res, route, parseAutoTrustRequest(parseJson(body)), (admin, request) => rulesWritten(admin.trust(request)));
        return;
      }
      if (route === '/ask') {
        const raw = parseJson(body);
        const sessionId = isRecord(raw) ? raw['sessionId'] : undefined;
        const spec = isRecord(raw) ? parseAskSpec(raw['spec']) : null;
        if (typeof sessionId !== 'string' || sessionId === '' || spec === null) {
          send(res, 400);
          return;
        }
        const ask = { id: randomBytes(8).toString('hex'), spec, openedAt: now() };
        const opened = applyAskOpen(state, sessionId, ask, now());
        if (opened === null) {
          send(res, 404);
          return;
        }
        update(opened);
        // `finish` answers on the spot: `stop()` closes the sockets right after it runs.
        const closed = new AbortController();
        const finish = (reply: AskReply): void => {
          if (asks.get(sessionId)?.id === ask.id) asks.delete(sessionId);
          // The first answer wins: a rule that still waits for this ask ends here.
          closed.abort();
          if (!res.writableEnded) send(res, 200, reply);
          update(applyAskClose(state, sessionId, ask.id, now()));
        };
        // A newer ask for this session takes the card; the older caller learns it.
        asks.get(sessionId)?.finish({ error: 'replaced' });
        asks.set(sessionId, { id: ask.id, finish });
        // The caller went away before an answer: close the card.
        res.on('close', () => {
          if (asks.get(sessionId)?.id === ask.id) finish({ error: 'herd unavailable' });
        });
        const byRule = await auto.page(sessionId, ask, closed.signal);
        if (byRule !== null) finish({ answer: { ...byRule.answer, rule: byRule.rule } });
        return;
      }
      if (route === '/shutdown') {
        send(res, 204);
        void stop('asked');
        return;
      }
      send(res, 404);
    })().catch((error: unknown) => {
      log(`request failed: ${String(error)}`);
      if (!res.headersSent) send(res, 500);
      // The headers of a held hook are out: without a whole body, the script prints nothing.
      else if (!res.writableEnded) res.destroy();
    });
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_CLIENT_MESSAGE });
  http.on('upgrade', (req, socket, head) => {
    // Any throw here would crash the process: every path ends in a destroyed socket instead.
    try {
      const route = routeOf(req.url);
      if (route?.startsWith('/m/') === true) {
        const sessionId = pageSocketSession(req, route, pageAccess());
        if (sessionId === null) {
          socket.destroy();
          return;
        }
        wss.handleUpgrade(req, socket, head, (ws) => {
          refreshChrome();
          pages.add(ws, sessionId);
        });
        return;
      }
      if (!authorized(req)) {
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        onClient(ws);
      });
    } catch (error) {
      log(`upgrade failed: ${String(error)}`);
      socket.destroy();
    }
  });

  function onClient(ws: WebSocket): void {
      ws.on('error', () => {
        ws.terminate();
      });
      ws.on('message', (data) => {
        const message = parseClientMessage(parseJson(rawText(data)));
        if (message?.type === 'hello') {
          clients.set(ws, message.role);
          ws.send(JSON.stringify({ type: 'snapshot', protocol: PROTOCOL_VERSION, state, setup, days, pages: pagesOf(state), chrome: refreshChrome() } satisfies ServerMessage));
        } else if (message?.type === 'stop') {
          void stopSession(ws, message.sessionId);
        } else if (message?.type === 'open-page') {
          // Only to the asking client, like `stopped`.
          void openPage(message.sessionId, message).then((result) => {
            ws.send(JSON.stringify(result satisfies ServerMessage));
          });
        } else if (message?.type === 'set-chrome-profile') {
          setChromeProfile(message.profile);
        } else if (message?.type === 'auto-hold') {
          auto.hold(message.sessionId, message.waitId);
        } else if (message?.type === 'auto-undo') {
          auto.undo(message.sessionId, message.answerId, message.text);
        } else if (message?.type === 'auto-close') {
          auto.close(message.sessionId, message.answerId);
        } else if (message?.type === 'auto-sensitivity') {
          auto.setSensitivity(message.sessionId, message.itemId, message.sensitivity);
        } else if (message?.type === 'answer' && clients.get(ws) === 'view') {
          // Only views answer, and only the first answer counts; later ones find no pending request.
          pending.get(message.requestId)?.finish(message.behavior);
        }
      });
      ws.on('close', () => {
        clients.delete(ws);
      });
  }

  const refreshSetup = async (): Promise<void> => {
    const next = computeSetup(await listPlugins(options.exec), options.pluginVersion ?? HERD_PLUGIN_VERSION);
    const changed = setup === null || SETUP_PARTS.some((k) => next[k] !== setup?.[k]);
    setup = next;
    if (changed) broadcast({ type: 'setup', setup });
  };
  const poll = async (): Promise<void> => {
    // Another service took over the file (a start race): stop, so clients reconnect to it.
    const owner = readServiceInfo(options.home);
    if (owner?.pid !== process.pid || owner.port !== port) {
      log('service file now names another service, stopping');
      await stop('replaced');
      options.onIdleStop?.();
      return;
    }
    polls += 1;
    const polled = await listAgents(options.exec);
    if (polled instanceof Error) {
      if (polled.message !== lastPollError) log(`claude agents failed: ${polled.message}`);
      lastPollError = polled.message;
    } else {
      lastPollError = '';
      const rows = options.helperCwd === undefined ? polled : polled.filter((row) => row.cwd !== options.helperCwd);
      update(applyAgentsPoll(state, rows, now(), resolve));
    }
    // Before the prune: an end the transcript holds keeps its exit code.
    await tailTranscripts();
    if (stopped !== undefined) return;
    update(pruneStale(state, now(), isAlive));
    if (polls % SETUP_EVERY_POLLS === 0) await refreshSetup();
  };

  await new Promise<void>((done, fail) => {
    http.once('error', fail);
    http.listen(0, '127.0.0.1', () => {
      done();
    });
  });
  const address = http.address();
  if (address === null || typeof address === 'string') throw new Error('no TCP address');
  const port = address.port;
  // Same port on `::1`, same handlers, so `localhost` cannot reach anyone else's listener.
  const http6 = createServer();
  http6.on('request', (req, res) => http.emit('request', req, res));
  http6.on('upgrade', (req, socket, head) => http.emit('upgrade', req, socket, head));
  const bind6 = await new Promise<NodeJS.ErrnoException | null>((done) => {
    http6.once('error', (error: NodeJS.ErrnoException) => { done(error); });
    http6.listen(port, '::1', () => { done(null); });
  });
  pageHost = pageHostFor(bind6);
  if (pageHost === '127.0.0.1') log('::1 port taken; session pages use 127.0.0.1');
  const closeHttp6 = (): Promise<void> =>
    new Promise<void>((done) => {
      if (!http6.listening) {
        done();
        return;
      }
      http6.close(() => { done(); });
      http6.closeAllConnections();
    });
  const logLine = (line: Omit<ServiceLogLine, 'at' | 'pid'>): void => {
    logService(options.home, { at: now(), pid: process.pid, ...line });
  };
  // One service per home: when a live one owns the file, this one leaves before writing it.
  const place = await findPlace(options.home, options.takeover ?? TAKEOVER_TIMES);
  if (place.kind === 'taken') {
    logLine({ event: 'left', reason: 'running', from: place.pid });
    await closeHttp6();
    await new Promise<void>((done) => {
      http.close(() => {
        done();
      });
    });
    throw new Error(`Herd service already running (pid ${String(place.pid)})`);
  }
  writeServiceInfo(options.home, { port, token, answerKey, pid: process.pid, protocol: PROTOCOL_VERSION });
  logLine(place.reason === 'first' ? { event: 'start', reason: 'first' } : { event: 'takeover', reason: place.reason, from: place.from });
  // `claude plugin list` can take seconds; clients must not wait for it.
  void refreshSetup();
  // Two starters (the reporter hook and the mod, or two windows) can both pass the check above and
  // write the file. The last writer owns it; the others leave now, not at their next poll.
  const raceCheck = setTimeout(() => {
    const owner = readServiceInfo(options.home);
    if (owner?.pid === process.pid && owner.port === port) return;
    log('another service took the service file at start, stopping');
    void stop('replaced').then(() => options.onIdleStop?.());
  }, RACE_CHECK_MS);

  let polling = false;
  const pollTimer = setInterval(() => {
    if (polling) return;
    polling = true;
    void poll().finally(() => {
      polling = false;
    });
  }, options.pollMs);
  let idleCheckAt = now();
  const idleTimer = setInterval(() => {
    // The computer slept: no mod could ask in that time.
    const slept = now() - idleCheckAt >= SLEPT_MS;
    idleCheckAt = now();
    if (slept || clients.size > 0 || Object.keys(state.agents).length > 0 || auto.isNeeded()) lastBusyAt = now();
    else if (now() - lastBusyAt >= options.idleStopMs) {
      log('idle, stopping');
      void stop('idle').then(() => options.onIdleStop?.());
    }
  }, Math.max(10, Math.min(options.idleStopMs / 2, 5_000)));
  const stopSource = options.source?.(emit);

  let stopped: Promise<void> | undefined;
  const stop = (reason: StopReason = 'signal'): Promise<void> => {
    stopped ??= (async () => {
      logLine({ event: 'stop', reason });
      clearTimeout(raceCheck);
      // Before the files are written: the end of a wait changes the state.
      auto.stop();
      if (historyTimer !== undefined) {
        clearTimeout(historyTimer);
        writeHistory();
      }
      if (usageTimer !== undefined) {
        clearTimeout(usageTimer);
        writeUsage();
      }
      // Write pending stats now: the debounce timer would die with the process.
      if (statsTimer !== undefined) {
        clearTimeout(statsTimer);
        if (stored.writable) {
          try {
            saveStats(options.home, days);
          } catch (error) {
            log(`could not write the stats file: ${String(error)}`);
          }
        }
      }
      clearInterval(pollTimer);
      clearInterval(idleTimer);
      stopSource?.();
      for (const timer of readTimers) clearTimeout(timer);
      readTimers.clear();
      summaries.abort();
      for (const { finish } of pending.values()) finish(undefined);
      for (const { finish } of [...asks.values()]) finish({ error: 'herd unavailable' });
      // Hooks that still wait get no answer: they print nothing, and the question stays with the owner.
      for (const res of autoWaits) endHeld(res, {});
      autoWaits.clear();
      for (const ws of clients.keys()) ws.terminate();
      pages.closeAll();
      removeServiceInfo(options.home, process.pid);
      wss.close();
      await closeHttp6();
      await new Promise<void>((done) => {
        http.close(() => {
          done();
        });
        http.closeAllConnections();
      });
    })();
    return stopped;
  };

  return { port, stop, emit };
}
