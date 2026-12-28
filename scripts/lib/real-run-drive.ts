// Starts and stops what a real run needs: the built service, Claude in a terminal or behind a host app, and the Herd page's socket.
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { promisify } from 'node:util';
import type { AskAnswer, PageClientMessage } from '../../packages/model/src/index.ts';
import { isRecord, num, str, type JsonRecord } from '../../packages/model/src/guards.ts';
import { checkHerdHome, isOwnerHome, otherServices, pageUrlOf, parseHostLine, parseJson, permissionPrompt, servicesFrom, yesKey, type OpenQuestion, type ToolCall } from './real-run-facts.ts';

const exec = promisify(execFile);

/** `print` is a host that shows no interface, as `claude -p` is: Herd's mod does not send prompts there. */
export type Transport = 'terminal' | 'vscode' | 'desktop' | 'print';

/** An error from outside of Herd that ended a run: the login, Claude itself, a program that is not there. */
export class Outside extends Error {}

/** Each wait of a run ends with an error when the run is stopped or out of time. */
export function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = (): void => {
      clearTimeout(timer);
      reject(signal.reason instanceof Error ? signal.reason : new Error('stopped'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop);
      resolve();
    }, ms);
    if (signal.aborted) stop();
    else signal.addEventListener('abort', stop, { once: true });
  });
}

/** The value once `read` gives one. Undefined after `limitMs`. */
export async function until<T>(read: () => T | undefined | Promise<T | undefined>, limitMs: number, signal: AbortSignal, everyMs = 300): Promise<T | undefined> {
  const end = Date.now() + limitMs;
  for (;;) {
    const value = await read();
    if (value !== undefined || Date.now() >= end) return value;
    await sleep(everyMs, signal);
  }
}

/** One failure can come from a busy computer: `work` gets a second try after `waitMs`. */
export async function onceMore<T>(work: () => Promise<T>, waitMs: number, signal: AbortSignal): Promise<T> {
  try {
    return await work();
  } catch {
    await sleep(waitMs, signal);
    return work();
  }
}

/**
 * Watches an open question for `ms`. A session that Herd does not show for `blindMs` is lost: nobody can say that its question
 * is still open.
 */
export async function watchOpen<View>(look: () => Promise<View | undefined>, isOpen: (view: View) => boolean, { ms, blindMs, everyMs, signal }: { readonly ms: number; readonly blindMs: number; readonly everyMs?: number; readonly signal: AbortSignal }): Promise<{ readonly heldMs: number; readonly isOpen: boolean; readonly isLost: boolean }> {
  const from = Date.now();
  let seenAt = from;
  const end = await until(async () => {
    const view = await look();
    if (view === undefined) return Date.now() - seenAt > blindMs ? 'lost' : undefined;
    seenAt = Date.now();
    return isOpen(view) ? undefined : 'closed';
  }, ms, signal, everyMs);
  return { heldMs: Date.now() - from, isOpen: end === undefined, isLost: end === 'lost' };
}

/** A pid alone could be a newer process of somebody else. */
export interface Proc {
  readonly pid: number;
  readonly start: string;
}

/** The process that has this pid now. */
export async function processOf(pid: number): Promise<Proc | undefined> {
  const { stdout } = await exec('ps', ['-o', 'lstart=', '-p', String(pid)]).catch(() => ({ stdout: '' }));
  return stdout.trim() === '' ? undefined : { pid, start: stdout.trim() };
}

/** Pid and start time of each process under `roots`, with the roots that are still the same process. */
async function family(roots: readonly Proc[]): Promise<ReadonlyMap<number, string>> {
  const { stdout } = await exec('ps', ['-axo', 'pid=,ppid=,lstart='], { maxBuffer: 16 * 1024 * 1024 });
  const rows = [...stdout.matchAll(/^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/gm)].map(([, pid, parent, start = '']) => ({ pid: Number(pid), parent: Number(parent), start }));
  const found = new Map<number, string>();
  let next = rows.filter(({ pid, start }) => roots.some((root) => root.pid === pid && root.start === start));
  while (next.length > 0) {
    for (const { pid, start } of next) found.set(pid, start);
    next = rows.filter(({ pid, parent }) => found.has(parent) && !found.has(pid));
  }
  return found;
}

function signalAll(pids: readonly number[], signal: NodeJS.Signals): void {
  for (const pid of pids) {
    try {
      process.kill(pid, signal);
    } catch {
      // It is gone.
    }
  }
}

/** Ends the processes under `roots`, the kind way first. Gives the pids that still run after it. */
export async function stopFamily(roots: readonly Proc[]): Promise<readonly number[]> {
  if (roots.length === 0) return [];
  const mine = [...await family(roots)].map(([pid, start]) => ({ pid, start }));
  const left = async (): Promise<readonly number[]> => {
    const now = await family(mine);
    return mine.filter(({ pid }) => now.has(pid)).map(({ pid }) => pid);
  };
  signalAll(mine.map(({ pid }) => pid), 'SIGTERM');
  for (let i = 0; i < 20 && (await left()).length > 0; i++) await new Promise((resolve) => setTimeout(resolve, 200));
  signalAll(await left(), 'SIGKILL');
  await new Promise((resolve) => setTimeout(resolve, 200));
  return left();
}

/**
 * What every process of a run gets from this shell: nothing of the session that runs the script, no key, and always the
 * Herd home of the run. Throws when that home is one of the owner, also through a link.
 */
function baseEnv(dir: string): NodeJS.ProcessEnv {
  const { PATH, USER, LOGNAME, SHELL, LANG } = process.env;
  mkdirSync(path.join(dir, 'herd'), { recursive: true });
  mkdirSync(path.join(dir, 'tmp'), { recursive: true });
  const env = { PATH, USER, LOGNAME, SHELL, LANG: LANG ?? 'en_US.UTF-8', TMPDIR: path.join(dir, 'tmp'), HERD_HOME: realpathSync(path.join(dir, 'herd')) };
  checkHerdHome(env, homedir());
  return env;
}

async function processesOf(pids: readonly number[]): Promise<readonly Proc[]> {
  return (await Promise.all(pids.map(processOf))).flatMap((proc) => proc ?? []);
}

function realOf(dir: string): string {
  try {
    return realpathSync(dir);
  } catch {
    return dir;
  }
}

/** The Herd services of the owner: they run from outside of `ownDir` with the Herd home of the owner. Tests have another home. Only looks. */
export async function ownerServices(ownDir: string, ownerHome = path.join(homedir(), '.claude-herd')): Promise<readonly Proc[]> {
  const { stdout } = await exec('ps', ['-axo', 'pid=,command='], { maxBuffer: 16 * 1024 * 1024 });
  const pids = await Promise.all(otherServices(stdout, ownDir).map(async (pid) => {
    const withEnv = await exec('ps', ['eww', '-o', 'command=', '-p', String(pid)]).catch(() => ({ stdout: '' }));
    return isOwnerHome(withEnv.stdout, ownerHome, realOf) ? [pid] : [];
  }));
  return processesOf(pids.flat());
}

/** The start time, parent and command of a process. Undefined when it is gone. */
export async function processLine(pid: number): Promise<string | undefined> {
  const { stdout } = await exec('ps', ['-o', 'lstart=,ppid=,command=', '-p', String(pid)]).catch(() => ({ stdout: '' }));
  return stdout.trim() === '' ? undefined : stdout.trim();
}

/** Ends the Herd services of this plugin copy. A session of a run can start one after the run looked for the last time. */
export async function stopServicesFrom(plugin: string): Promise<readonly number[]> {
  const { stdout } = await exec('ps', ['-axo', 'pid=,command='], { maxBuffer: 16 * 1024 * 1024 });
  return stopFamily(await processesOf(servicesFrom(stdout, plugin)));
}

function childExit(child: ChildProcess): () => string | undefined {
  let end: string | undefined;
  child.on('error', (error) => { end = error.message; });
  child.on('exit', (code, signal) => { end = signal ?? `exit ${String(code)}`; });
  return () => end;
}

export interface Service {
  readonly process: Proc;
  readonly port: number;
  /** Where the service reads the user's rules: proof that they are not the owner's. */
  readonly userRules: string;
  snapshot(): Promise<unknown>;
  exit(): string | undefined;
  /** The pid of another service that took over the Herd home. */
  intruder(): number | undefined;
}

interface ServiceFile {
  readonly pid: number;
  readonly port: number;
  readonly token: string;
}

function readServiceFile(herdHome: string): ServiceFile | undefined {
  const file = path.join(herdHome, 'service.json');
  const json = existsSync(file) ? parseJson(readFileSync(file, 'utf8')) : undefined;
  if (!isRecord(json)) return undefined;
  const [pid, port, token] = [num(json, 'pid'), num(json, 'port'), str(json, 'token')];
  return pid === undefined || port === undefined || token === undefined ? undefined : { pid, port, token };
}

/** Keeps what the deciding agent gets, as nothing else shows on which text a rule decided. The agent gets the same input. */
function claudeWrapper(dir: string): string {
  const [calls, inputs] = [path.join(dir, 'model-calls.log'), path.join(dir, 'decisions')];
  return `#!/bin/sh
export HOME='${process.env['HOME'] ?? ''}'
[ "$2" = --model ] || exec claude "$@"
echo "$(date +%s) $3" >> '${calls}'
[ "$3" = haiku ] && exec claude "$@"
input='${inputs}'/$$.txt
cat > "$input"
exec claude "$@" < "$input"
`;
}

/**
 * Starts the built service with a home of its own: `HOME` moves the user's rules, `HERD_HOME` all the rest. Only the
 * `claude` that the service calls to decide gets the real `HOME`, as the login needs it. It reads no settings and no rules.
 */
export async function startService(dir: string, plugin: string, project: string, signal: AbortSignal): Promise<Service> {
  const home = path.join(dir, 'home');
  const env = baseEnv(dir);
  mkdirSync(home, { recursive: true });
  const claude = path.join(dir, 'claude.sh');
  mkdirSync(path.join(dir, 'decisions'), { recursive: true });
  writeFileSync(claude, claudeWrapper(dir));
  chmodSync(claude, 0o755);
  const log = openSync(path.join(dir, 'service.log'), 'a');
  const child = spawn(process.execPath, [path.join(plugin, 'bin', 'herd-service.cjs')], { cwd: dir, env: { ...env, HOME: home, HERD_CLAUDE: claude }, stdio: ['ignore', log, log] });
  const exit = childExit(child);
  try {
    return await connect(child, exit, dir, project, signal);
  } catch (error) {
    const own = child.pid === undefined || exit() !== undefined ? undefined : await processOf(child.pid);
    await stopFamily(own === undefined ? [] : [own]);
    // Without a pid the program itself did not start. Anything later is a failure of the service.
    if (child.pid === undefined) throw new Outside(`the process of the Herd service did not start: ${exit() ?? ''}`);
    throw error;
  }
}

async function connect(child: ChildProcess, exit: () => string | undefined, dir: string, project: string, signal: AbortSignal): Promise<Service> {
  const home = path.join(dir, 'home');
  const herdHome = path.join(dir, 'herd');
  const info = await until(() => {
    const found = readServiceFile(herdHome);
    if (found === undefined && exit() === undefined) return undefined;
    return found ?? null;
  }, 15_000, signal);
  if (info === undefined || info === null || info.pid !== child.pid) throw new Error(`the Herd service did not start: ${exit() ?? 'no service file'}`);
  const { port, token, pid } = info;
  const request = async (route: string, body?: object): Promise<unknown> => {
    const post = body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) };
    const reply = await fetch(`http://127.0.0.1:${String(port)}${route}`, { headers: { 'x-herd-token': token, 'content-type': 'application/json' }, signal: AbortSignal.timeout(10_000), ...post });
    if (!reply.ok) throw new Error(`the Herd service answered ${String(reply.status)} to ${route}`);
    return parseJson(await reply.text());
  };
  const own = await processOf(pid);
  if (own === undefined) throw new Error('the Herd service stopped at its start');
  const rules = await request('/auto-rules/list', { cwd: project });
  const files: readonly unknown[] = isRecord(rules) && Array.isArray(rules['files']) ? rules['files'] : [];
  const user = files.filter(isRecord).find((file) => file['scope'] === 'user');
  const userRules = user === undefined ? '' : (str(user, 'path') ?? '');
  if (!userRules.startsWith(`${home}${path.sep}`)) throw new Error(`the service would read the rules of the owner: ${userRules}`);
  return {
    process: own,
    port,
    userRules,
    snapshot: () => onceMore(() => request('/snapshot'), 1_000, signal),
    exit,
    intruder: () => {
      const now = readServiceFile(herdHome);
      return now === undefined || now.pid === pid ? undefined : now.pid;
    },
  };
}

/** The Herd page of one session, without its drawing: the same address, cookie, socket and messages. */
export interface Page {
  send(message: PageClientMessage): void;
  close(): void;
}

export async function openPage(snapshot: unknown, sessionId: string): Promise<Page> {
  const url = new URL(pageUrlOf(snapshot, sessionId) ?? 'about:blank');
  if (url.protocol !== 'http:') throw new Error('the session has no Herd page');
  const reply = await fetch(url, { redirect: 'manual' });
  const cookie = reply.headers.get('set-cookie')?.split(';')[0];
  if (reply.status !== 302 || cookie === undefined) throw new Error(`the Herd page answered ${String(reply.status)}`);
  const socket = new WebSocket(`ws://${url.host}/m/${sessionId}/ws`, { headers: { cookie, origin: url.origin } });
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener('message', () => { resolve(); }, { once: true });
    socket.addEventListener('error', () => { reject(new Error('the socket of the Herd page did not open')); }, { once: true });
  });
  return {
    send: (message) => {
      if (socket.readyState !== WebSocket.OPEN) throw new Error('the socket of the Herd page is closed');
      socket.send(JSON.stringify(message));
    },
    close: () => { socket.close(); },
  };
}

export interface ClaudeOptions {
  readonly dir: string;
  readonly project: string;
  readonly plugin: string;
  readonly model: string;
  readonly sessionId: string;
  readonly signal: AbortSignal;
  /** The owner allowed something that Claude Code asked for. */
  readonly allowed: (what: string) => void;
}

export interface Claude {
  readonly roots: readonly Proc[];
  /** Types a prompt and sends it, as the owner. */
  prompt(text: string): Promise<void>;
  /** Answers the open question dialog: one label for each question. */
  dialog(call: ToolCall, labels: readonly string[]): Promise<void>;
  approvePlan(): Promise<void>;
  /** Lets a permission prompt of the terminal through, never the open `question`. The host protocol does it by itself. */
  permit(question: string | undefined): Promise<void>;
  /** How Claude ended, or undefined while it runs. */
  exit(): Promise<string | undefined>;
  /** What the terminal shows. */
  screen(): Promise<string>;
}

/** The tools that the owner allowed in advance. Permission prompts are not what these runs test, and no rule answers them. */
const ALLOWED = 'Bash,Edit,Write,Read,Glob,Grep,Agent,Task,TaskCreate,TaskUpdate,TaskList,TaskGet,TaskStop,TaskOutput,TodoWrite,ToolSearch,EnterPlanMode';

function claudeArgs({ plugin, model, sessionId }: ClaudeOptions): readonly string[] {
  return ['--plugin-dir', plugin, '--setting-sources', 'project', '--strict-mcp-config', '--model', model, '--permission-mode', 'default', '--session-id', sessionId, '--allowedTools', ALLOWED];
}

const claudeEnv = (dir: string): NodeJS.ProcessEnv => ({ ...baseEnv(dir), HOME: process.env['HOME'] });

/** The place of each label in its question, from 1, as the terminal numbers them. */
function places(call: ToolCall, labels: readonly string[]): readonly string[] {
  return questionsOf(call.input).map(({ options }, i) => String(options.indexOf(labels[i] ?? '') + 1));
}

export function questionsOf(input: JsonRecord): readonly OpenQuestion[] {
  const questions: readonly unknown[] = Array.isArray(input['questions']) ? input['questions'] : [];
  return questions.filter(isRecord).map((item) => {
    const given: readonly unknown[] = Array.isArray(item['options']) ? item['options'] : [];
    const options = given.filter(isRecord);
    const detail = [str(item, 'header'), ...options.map((option) => str(option, 'description'))].filter((text) => text !== undefined).join('\n');
    return { question: str(item, 'question') ?? '', options: options.map((option) => str(option, 'label') ?? ''), detail };
  });
}

/** A permission prompt must stand this long: the call of a question can come into the transcript after its dialog. */
const PROMPT_STANDS_MS = 4_000;

/** Claude in a terminal of its own tmux server, so no tmux of the owner is touched. */
export async function startTerminal(options: ClaudeOptions): Promise<Claude> {
  const { dir, project, sessionId, signal, allowed } = options;
  const socket = `herd-real-${sessionId.slice(0, 8)}`;
  const env = { ...claudeEnv(dir), TERM: 'xterm-256color' };
  const tmux = async (...args: readonly string[]): Promise<string> => (await exec('tmux', ['-L', socket, '-f', '/dev/null', ...args], { env })).stdout;
  await tmux('new-session', '-d', '-s', 'run', '-x', '150', '-y', '60', '-c', project, '-e', `HERD_HOME=${checkHerdHome(env, homedir())}`, 'claude', ...claudeArgs(options), ';', 'set-option', '-g', 'remain-on-exit', 'on');
  const [server, pane] = (await tmux('display-message', '-p', '-t', 'run', '#{pid} #{pane_pid}')).trim().split(' ').map(Number);
  if (server === undefined || pane === undefined) throw new Error('tmux gave no pid');
  const roots = await processesOf([server, pane]);
  const screen = (): Promise<string> => tmux('capture-pane', '-p', '-t', 'run');
  const press = async (...keys: readonly string[]): Promise<void> => {
    for (const key of keys) {
      await tmux('send-keys', '-t', 'run', key);
      await sleep(600, signal);
    }
  };
  const fails = async (error: Error): Promise<never> => {
    await stopFamily(roots);
    throw error;
  };
  // A new folder: Claude Code asks once whether to trust it.
  const ready = await until(async () => {
    const text = await screen();
    if (/pane is dead/i.test(text)) return false;
    if (/trust this folder/i.test(text)) await press(...(/❯.*\bYes\b/.test(text) ? [] : ['Down']), 'Enter');
    return /^\s*[>❯]\s/m.test(text) && !/trust/i.test(text) ? true : undefined;
  }, 45_000, signal, 700).catch(fails);
  if (ready !== true) {
    const text = await screen().catch(() => '');
    writeFileSync(path.join(dir, 'last-screen.txt'), text);
    return fails(new Outside(`the terminal of Claude ${ready === false ? 'ended at its start' : 'did not get ready in 45 s'}: ${text.split('\n').map((line) => line.trim()).filter((line) => line !== '').slice(-4).join(' | ').slice(0, 300)}`));
  }
  let standing: { readonly text: string; readonly since: number } | undefined;
  return {
    roots,
    screen,
    prompt: async (text) => {
      await tmux('send-keys', '-t', 'run', '-l', '--', text);
      await sleep(700, signal);
      await press('Enter');
    },
    dialog: async (call, labels) => { await press(...places(call, labels)); },
    approvePlan: async () => {
      const key = await until(async () => yesKey(await screen()), 10_000, signal);
      if (key === undefined) throw new Error('the plan dialog shows no yes');
      await press(key);
    },
    permit: async (question) => {
      const found = permissionPrompt(await screen(), question);
      if (found === undefined || found.text !== standing?.text) {
        standing = found === undefined ? undefined : { text: found.text, since: Date.now() };
        return;
      }
      if (Date.now() - standing.since < PROMPT_STANDS_MS) return;
      standing = undefined;
      allowed(found.text.slice(0, 300));
      await press(found.key);
    },
    exit: async () => {
      const [dead, status] = (await tmux('display-message', '-p', '-t', 'run', '#{pane_dead} #{pane_dead_status}').catch(() => '1 the terminal is gone')).trim().split(' ');
      return dead === '1' ? `exit ${status ?? '?'}` : undefined;
    },
  };
}

const ENTRY = { vscode: 'claude-vscode', desktop: 'claude-desktop' } as const;

/** Claude behind the host protocol, as the VS Code extension and Claude Desktop run it. */
export async function startHost(options: ClaudeOptions, transport: Exclude<Transport, 'terminal'>): Promise<Claude> {
  const { dir, project, signal, allowed } = options;
  const args = ['--output-format', 'stream-json', '--verbose', '--input-format', 'stream-json', '--permission-prompt-tool', 'stdio', ...claudeArgs(options)];
  const entry = transport === 'print' ? undefined : ENTRY[transport];
  const errors = openSync(path.join(dir, 'claude.err'), 'a');
  const env = { ...claudeEnv(dir), ...(entry === undefined ? {} : { CLAUDE_CODE_ENTRYPOINT: entry }) };
  checkHerdHome(env, homedir());
  const child = spawn('claude', [...(entry === undefined ? ['-p'] : []), ...args], { cwd: project, env, stdio: ['pipe', 'pipe', errors] });
  const { stdin, stdout } = child;
  if (stdin === null || stdout === null) throw new Error('Claude has no pipes');
  const exit = childExit(child);
  const open = new Map<string, { readonly requestId: string; readonly input: JsonRecord }>();
  const replies = new Map<string, boolean>();
  stdin.on('error', () => undefined);
  const send = (message: object): void => { stdin.write(`${JSON.stringify(message)}\n`); };
  const allow = (requestId: string, updatedInput: object): void => {
    send({ type: 'control_response', response: { subtype: 'success', request_id: requestId, response: { behavior: 'allow', updatedInput } } });
  };
  createInterface({ input: stdout }).on('line', (line) => {
    const message = parseHostLine(line);
    if (message?.kind === 'reply') replies.set(message.requestId, message.isOk);
    if (message?.kind === 'cancel') for (const [tool, { requestId }] of open) if (requestId === message.requestId) open.delete(tool);
    if (message?.kind !== 'permission') return;
    const { requestId, tool, input } = message;
    if (tool === 'AskUserQuestion' || tool === 'ExitPlanMode') {
      open.set(tool, { requestId, input });
      return;
    }
    allowed(`${tool}: ${JSON.stringify(input).slice(0, 200)}`);
    allow(requestId, input);
  });
  const ask = async (requestId: string, request: object): Promise<void> => {
    send({ type: 'control_request', request_id: requestId, request });
    if ((await until(() => replies.get(requestId) ?? (exit() === undefined ? undefined : false), 45_000, signal)) !== true) throw new Outside(`Claude did not accept ${requestId}: ${exit() ?? 'no answer'}`);
  };
  const roots = await processesOf(child.pid === undefined ? [] : [child.pid]);
  try {
    await ask('initialize', { subtype: 'initialize' });
    // The extension draws the interface of mods, and says so with this message.
    if (transport !== 'print') await ask('ui_attach', { subtype: 'ui_attach', surface: transport, client_id: 'herd-real-run', viewport: { columns: 100, rows: 40, isFullscreen: false } });
  } catch (error) {
    await stopFamily(roots);
    throw error;
  }
  const answer = async (tool: string, change: (input: JsonRecord) => object): Promise<void> => {
    const asked = await until(() => open.get(tool), 10_000, signal);
    if (asked === undefined) throw new Error(`the host has no open ${tool}`);
    open.delete(tool);
    allow(asked.requestId, change(asked.input));
  };
  return {
    roots,
    // The stamp that the prompt box of the extension gives.
    prompt: (text) => {
      send({ type: 'user', session_id: '', parent_tool_use_id: null, origin: { kind: 'human' }, message: { role: 'user', content: [{ type: 'text', text }] } });
      return Promise.resolve();
    },
    dialog: (_call, labels) => answer('AskUserQuestion', (input) => ({ ...input, answers: Object.fromEntries(questionsOf(input).map(({ question }, i) => [question, labels[i] ?? ''])) })),
    approvePlan: () => answer('ExitPlanMode', (input) => input),
    permit: () => Promise.resolve(),
    exit: () => Promise.resolve(exit()),
    screen: () => Promise.resolve(''),
  };
}

/** The owner's answer to a question on the Herd page. */
export function pageAnswer(kind: 'choice' | 'approval' | 'text', text: string): AskAnswer {
  if (kind === 'approval') return { kind, decision: 'approve' };
  return kind === 'choice' ? { kind, choice: text } : { kind, text };
}
