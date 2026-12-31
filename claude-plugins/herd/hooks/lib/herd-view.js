// Generated from packages/model by claude-plugins/herd/esbuild.mjs. Do not edit.

// ../../packages/model/src/state.ts
var DEFAULT_STATE_SETTINGS = { quietAfterMs: 25e3, nearDoneRatio: 0.75 };
function deriveState(agent, now, settings = DEFAULT_STATE_SETTINGS, processAlive = false) {
  if (agent.endedAt !== void 0) return agent.failReason !== void 0 ? "failed" : processAlive && agent.closedAt === void 0 ? "idle" : "shipped";
  if (agent.question !== void 0) return "needs-you";
  if (now - agent.lastStepAt >= settings.quietAfterMs) return "quiet";
  const tasks = agent.tasks;
  if (tasks !== void 0 && tasks.total > 0 && tasks.done / tasks.total >= settings.nearDoneRatio) return "near";
  return "running";
}

// ../../packages/model/src/guards.ts
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function str(record, key) {
  const value = record[key];
  return typeof value === "string" ? value : void 0;
}
function num(record, key) {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) ? value : void 0;
}
function bool(record, key) {
  const value = record[key];
  return typeof value === "boolean" ? value : void 0;
}

// ../../packages/model/src/prompt-excerpt.ts
var PROMPT_MAX = 4e3;

// ../../packages/model/src/hook-event.ts
function isTaskNotification(prompt) {
  return prompt.trimStart().startsWith("<task-notification>");
}

// ../../packages/model/src/auto-rules.ts
var AUTO_SCOPES = ["user", "project", "local"];
var AUTO_WAIT_DEFAULT_S = 90;
var AUTO_WAIT_MIN_S = 5;
var AUTO_WAIT_MAX_S = 600;
var AUTO_SENSITIVITIES = ["strict", "balanced", "relaxed"];
var SENSITIVITY_WORDS = {
  strict: { name: "Strict", hint: "Also stops on a risky word anywhere in the text around the question." },
  balanced: { name: "Balanced", hint: "Also stops on a risky word in the question, its options, a plan or the whole chat message." },
  relaxed: { name: "Relaxed", hint: "Only the agent decides. No second check if it misjudges a risky step." }
};
var RULE_TEXT_MAX = 300;
var HIDDEN_CHAR = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/u;
function isWaitSeconds(value) {
  return typeof value === "number" && Number.isInteger(value) && value >= AUTO_WAIT_MIN_S && value <= AUTO_WAIT_MAX_S;
}
function ruleWaitSeconds({ waitSeconds }) {
  return waitSeconds ?? AUTO_WAIT_DEFAULT_S;
}
function isSensitivity(value) {
  return AUTO_SENSITIVITIES.some((level) => level === value);
}
function ruleSensitivity({ sensitivity }) {
  return sensitivity ?? "strict";
}

// ../../packages/model/src/design-tokens.ts
var PALETTE = {
  dark: { ok: "#4cc283", run: "#6ea2ff", review: "#e0b453", fix: "#f08a62", block: "#ff7a70", wait: "#8b97a6" },
  light: { ok: "#1f8a4c", run: "#2f6fd6", review: "#8a5a00", fix: "#b4451f", block: "#b3261e", wait: "#7a8594" }
};
var TASK_STATE_TONE = {
  done: "ok",
  running: "run",
  review: "review",
  fixing: "fix",
  blocked: "block",
  failed: "block",
  pending: "wait",
  skipped: "wait"
};
var TASK_STATE_ORDER = ["done", "review", "fixing", "running", "blocked", "failed", "pending", "skipped"];
var TASK_STATE_LABEL = {
  done: "Done",
  running: "Running",
  review: "In review",
  fixing: "Fixing",
  blocked: "Blocked",
  failed: "Failed",
  pending: "Pending",
  skipped: "Skipped"
};
var TASK_STATE_GLYPH = {
  done: "\u2713",
  running: "\u25B6",
  review: "\u{1F453}",
  fixing: "\u{1F41E}",
  blocked: "\u26D4",
  failed: "\u2715",
  pending: "\u25CB",
  skipped: "\u2933"
};
var FINISHED_STATES = ["done", "skipped"];
var AGENT_STATE_TONE = {
  running: "run",
  near: "ok",
  "needs-you": "review",
  quiet: "wait",
  idle: "wait",
  shipped: "ok",
  failed: "block"
};
var AGENT_STATE_LABEL = {
  running: "Running",
  near: "Near done",
  "needs-you": "Needs you",
  quiet: "Quiet",
  idle: "Idle",
  shipped: "Shipped",
  failed: "Failed"
};
var AGENT_STATE_HINT = {
  near: "75%+ of its tasks",
  "needs-you": "Claude waits for your answer",
  quiet: "no step for a while",
  idle: "turn ended, waiting for your prompt",
  shipped: "finished successfully",
  failed: "error, or stopped by you"
};
function agentStateTitle(state) {
  const hint = state === "running" ? void 0 : AGENT_STATE_HINT[state];
  return hint === void 0 ? AGENT_STATE_LABEL[state] : `${AGENT_STATE_LABEL[state]}: ${hint}`;
}
var AGENT_STATE_GLYPH = {
  running: "\u273B",
  near: "\u273B",
  "needs-you": "?",
  quiet: "\u23F8",
  idle: "\u23F8",
  shipped: "\u2713",
  failed: "\u2715"
};
var ON_TONE = { dark: "#11161d", light: "#ffffff" };
var INK = {
  nowStep: "#7aa7c7",
  /** The current step in the sidebar's step list. */
  nowLine: "#9cdcfe",
  badgeLabel: "#555555",
  badgeCount: "#3a3a3a",
  onBadge: "#ffffff",
  /** The fallback of the sidebar's `--line` colour. It draws the state ring's track and an idle chart bar. */
  line: "#333",
  /** The fallback of the sidebar's `--dim` colour. It draws the agent dots over a chart bar. */
  dim: "#8a8a8a"
};
var RING = { box: 20, radius: 8, stroke: 2, length: 50.3 };
var CHART = {
  barPx: 3,
  gapPx: 1,
  /** A bar with no work is a low tick this tall. */
  idlePx: 2,
  /** A bar with any work is at least this tall, on every chart height: always taller than the idle tick. */
  minBarPx: 3,
  /** Task and group charts keep at most this many bars, the newest. */
  taskBars: 24,
  /** A task row's chart (the page's Activity column) has at most this many bars: up to 6 hours of the task fit (bars grow to 30 minutes); a longer task keeps its newest bars. */
  rowBars: 12,
  /** A session chart has at most this many bars. */
  sessionBars: 60,
  /** The sidebar's mini chart is this tall (border box): the bars, the dot band and the band under the bars. */
  miniPx: 14,
  /** The sidebar's full chart is this tall (border box). */
  fullPx: 28,
  /** A chart with marks keeps this band above its bars for the agent dots. */
  dotBandPx: 4,
  /** The wait mark under a bar is this tall. */
  waitMarkPx: 2,
  /** The wait mark sits this far under its bar. */
  waitGapPx: 1,
  /** The most agent dots over one bar. */
  maxDots: 3,
  /** Bar sizes in minutes. The smallest that fits the span is used. */
  sizeStepsMin: [1, 2, 5, 10, 15, 30]
};
var CHART_TEXT = { open: "now", range: " \u2013 ", join: " \xB7 ", barSize: "1 bar = {n} min" };
function barSizeText(barMinutes) {
  return CHART_TEXT.barSize.replace("{n}", String(barMinutes));
}
function chartEndText(toMs, nowMs) {
  return toMs === void 0 ? CHART_TEXT.open : formatClock(toMs, nowMs);
}
function chartLabel(from, to, barMinutes) {
  return `${from}${CHART_TEXT.range}${to}${CHART_TEXT.join}${barSizeText(barMinutes)}`;
}
var TERMINAL_CHART = { blocks: "\u2581\u2582\u2583\u2584\u2585\u2586\u2587\u2588", work: "run", idle: "wait" };
var GLYPH = { cell: "\u25A0", waitMark: "\u270B" };
var AGENT_KIND_BADGE = { main: "main", agent: "agent", shell: "shell" };
var GUESSED_WORD = "guessed";
function plural(n, word) {
  return `${String(n)} ${word}${n === 1 ? "" : "s"}`;
}
var ROW_WORDS = {
  needsYou: "needs you",
  waiting: "Claude is waiting for you",
  monitor: "Monitor \u2197",
  taskPage: "Task page on claude.ai \u2197",
  nothing: "Nothing reported yet."
};
var CHIP_GLYPH = { worktree: "\u2387", branch: "\u2442", errors: "\u26A0", tokens: "\u25D4" };
var DONE_WORD = "done";
function pctDoneText(pct) {
  return `${String(pct)}% ${DONE_WORD}`;
}
function needsYouLine(a) {
  return `${a.name} \xB7 ${a.repo.name}: ${a.question ?? ROW_WORDS.waiting}`;
}
var NO_TASK_LINE_WORD = "working with no task";
var BAND_WORDS = { waits: "waits on you", working: "working", idle: "nothing running", join: " \xB7 " };
var PICTURE_AGENT_STATE = { running: "running", done: "done", failed: "failed", stopped: "skipped" };
var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
var pad2 = (n) => String(n).padStart(2, "0");
function formatClock(ms, nowMs) {
  const d = new Date(ms);
  const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  if (d.toDateString() === new Date(nowMs).toDateString()) return time;
  return `${MONTHS[d.getMonth()] ?? ""} ${String(d.getDate())}, ${time}`;
}
function formatSpan(ms) {
  const m = Math.max(0, Math.floor(ms / 6e4));
  return m < 60 ? `${String(m)}m` : `${String(Math.floor(m / 60))}h ${pad2(m % 60)}m`;
}
function formatSince(ms) {
  return ms < 6e4 ? "<1m" : formatSpan(ms);
}
function formatAgo(ms) {
  return `${formatSince(ms)} ago`;
}
var PAGE_TIME_SCRIPT = [
  `const MONTHS = ${JSON.stringify(MONTHS)};`,
  'const pad2 = n => String(n).padStart(2, "0");',
  'const clock = (d, withDate) => (withDate ? `${MONTHS[d.getMonth()]} ${d.getDate()}, ` : "") + `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;',
  "function duration(ms) { const m = Math.max(0, Math.floor(ms / 60000)); return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${pad2(m % 60)}m`; }"
];
var at = (day, h, m) => new Date(2026, 11, day, h, m).getTime();
var TIME_FIXTURES = [
  { kind: "clock", ms: at(16, 11, 27), nowMs: at(16, 12, 32), text: "11:27" },
  { kind: "clock", ms: at(16, 0, 5), nowMs: at(16, 23, 59), text: "00:05" },
  { kind: "clock", ms: at(15, 23, 10), nowMs: at(16, 12, 32), text: "Dec 15, 23:10" },
  { kind: "clock", ms: at(2, 9, 4), nowMs: at(16, 12, 32), text: "Dec 2, 09:04" },
  { kind: "span", ms: 13 * 6e4, text: "13m" },
  { kind: "span", ms: 59 * 6e4 + 59e3, text: "59m" },
  { kind: "span", ms: 125 * 6e4, text: "2h 05m" },
  { kind: "span", ms: 65 * 6e4, text: "1h 05m" }
];

// ../../packages/model/src/stats.ts
function parseDayStats(value) {
  if (!isRecord(value)) return null;
  const shipped = num(value, "shipped");
  const failed = num(value, "failed");
  const agentMs = num(value, "agentMs");
  const fastestMs = num(value, "fastestMs");
  if (shipped === void 0 || failed === void 0 || agentMs === void 0) return null;
  return fastestMs === void 0 ? { shipped, failed, agentMs } : { shipped, failed, agentMs, fastestMs };
}
function parseDays(value) {
  const days = {};
  if (!isRecord(value)) return days;
  for (const [key, entry] of Object.entries(value)) {
    const day = parseDayStats(entry);
    if (day !== null) days[key] = day;
  }
  return days;
}
function dayKey(ms) {
  const d = new Date(ms);
  return `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function previousDay(key) {
  const [y, m, d] = key.split("-").map(Number);
  return dayKey(new Date(y ?? 1970, (m ?? 1) - 1, (d ?? 1) - 1, 12).getTime());
}
function isWeekend(key) {
  const [y, m, d] = key.split("-").map(Number);
  const weekday = new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1, 12).getDay();
  return weekday === 0 || weekday === 6;
}
function streak(days, today, mode) {
  const counts = (key2) => !(mode === "workdays" && isWeekend(key2));
  const shipped = (key2) => (days[key2]?.shipped ?? 0) > 0;
  let key = today;
  if (!shipped(key) || !counts(key)) key = previousDay(key);
  let n = 0;
  for (let i = 0; i < 4e3; i++) {
    if (counts(key)) {
      if (!shipped(key)) break;
      n += 1;
    }
    key = previousDay(key);
  }
  return n;
}
function badgeStats(state, days, nowMs, mode) {
  const todayKey = dayKey(nowMs);
  const isToday = state.today.day === todayKey;
  const live = isToday ? state.today : { shipped: 0, failed: 0, agentMs: 0 };
  const merged = { ...days, [todayKey]: live };
  const ended = live.shipped + live.failed;
  return {
    shipped: live.shipped,
    successPercent: ended === 0 ? null : Math.round(live.shipped / ended * 100),
    streak: streak(merged, todayKey, mode),
    ...live.fastestMs === void 0 ? {} : { fastestMs: live.fastestMs },
    agentMs: live.agentMs
  };
}

// ../../packages/model/src/activity.ts
var TOOL_KINDS = ["reading", "editing", "commands", "delegating", "web", "other"];

// ../../packages/model/src/timeline.ts
var MAX_RUNS = 2e3;
var MS_PER_MINUTE = 6e4;
var BAR_SIZES = CHART.sizeStepsMin;
var minuteOf = (ms) => Math.floor(ms / MS_PER_MINUTE);
function barMinutesFor(durationMs, maxBars) {
  const minutes = Math.ceil(durationMs / MS_PER_MINUTE);
  return BAR_SIZES.find((size) => Math.ceil(minutes / size) <= maxBars) ?? 30;
}

// ../../packages/model/src/task-list.ts
var TASK_STATES = ["done", "skipped", "running", "review", "fixing", "blocked", "failed", "pending"];
var GROUP_SEPARATOR = " \xB7 ";
function splitSubject(subject) {
  const at2 = subject.indexOf(GROUP_SEPARATOR);
  if (at2 <= 0 || at2 + GROUP_SEPARATOR.length >= subject.length) return { title: subject };
  return { group: subject.slice(0, at2), title: subject.slice(at2 + GROUP_SEPARATOR.length) };
}
var ITEM_STATUS = new Map([
  ...TASK_STATES.map((state) => [state, state]),
  ["deleted", "deleted"],
  ["in_progress", "running"],
  ["completed", "done"]
]);
var isFinished = (state) => FINISHED_STATES.some((s) => s === state);
var WAITING_TASK_STATES = ["blocked"];
var taskWaits = (state, sessionWaiting) => sessionWaiting && WAITING_TASK_STATES.some((s) => s === state);
function taskCounts(list) {
  return { done: list.filter((row) => isFinished(row.state)).length, total: list.length };
}

// ../../packages/model/src/auto-rules-api.ts
var CHANGE_CODES = {
  "duplicate-id": true,
  "not-found": true,
  "bad-id": true,
  "bad-when": true,
  "bad-how": true,
  "bad-wait": true,
  "bad-sensitivity": true,
  "bad-note": true,
  "incomplete-rule": true,
  "unreadable-twin": true,
  stale: true,
  untrusted: true,
  "bad-file": true,
  activates: true,
  "trust-not-saved": true,
  "write-failed": true,
  "partial-write": true,
  "unsafe-path": true
};
var RULE_STATUSES = { on: true, off: true, untrusted: true, overridden: true, "turned-off": true };
function isChangeCode(value) {
  return Object.hasOwn(CHANGE_CODES, value);
}
function isRuleStatus(value) {
  return Object.hasOwn(RULE_STATUSES, value);
}
function isScope(value) {
  return AUTO_SCOPES.some((scope) => scope === value);
}
function listOf(value, parse) {
  if (!Array.isArray(value)) return null;
  const items = value;
  const parsed = [];
  for (const item of items) {
    const next = parse(item);
    if (next === null) return null;
    parsed.push(next);
  }
  return parsed;
}
var text = (value) => typeof value === "string" ? value : null;
function parseRef(json) {
  if (!isRecord(json)) return null;
  const { scope } = json;
  const id = str(json, "id");
  return isScope(scope) && id !== void 0 ? { scope, id } : null;
}
var RULE_KEYS = ["id", "when", "action", "how", "waitSeconds", "sensitivity", "enabled", "note"];
var CHANGE_KEYS = {
  add: ["kind", "scope", "rule"],
  edit: ["kind", "scope", "id", "set"],
  delete: ["kind", "scope", "id"],
  move: ["kind", "scope", "id", "to", "set"]
};
function isKind(value) {
  return typeof value === "string" && Object.hasOwn(CHANGE_KEYS, value);
}
function hasOnly(json, keys) {
  return Object.keys(json).every((key) => keys.includes(key));
}
function isAction(value) {
  return value === "approve" || value === "decide";
}
function parsePatch(json) {
  if (!isRecord(json) || !hasOnly(json, RULE_KEYS)) return null;
  const { id, when, action, how, waitSeconds, sensitivity, enabled, note } = json;
  if (id !== void 0 && typeof id !== "string") return null;
  if (when !== void 0 && typeof when !== "string") return null;
  if (enabled !== void 0 && typeof enabled !== "boolean") return null;
  if (note !== void 0 && note !== null && typeof note !== "string") return null;
  if (action !== void 0 && !isAction(action)) return null;
  if (how !== void 0 && how !== null && typeof how !== "string") return null;
  if (waitSeconds !== void 0 && waitSeconds !== null && typeof waitSeconds !== "number") return null;
  if (sensitivity !== void 0 && sensitivity !== null && !isSensitivity(sensitivity)) return null;
  return {
    ...id === void 0 ? {} : { id },
    ...when === void 0 ? {} : { when },
    ...action === void 0 ? {} : { action },
    ...how === void 0 ? {} : { how },
    ...waitSeconds === void 0 ? {} : { waitSeconds },
    ...sensitivity === void 0 ? {} : { sensitivity },
    ...enabled === void 0 ? {} : { enabled },
    ...note === void 0 ? {} : { note }
  };
}
function parseNewRule(json) {
  if (!isRecord(json) || !hasOnly(json, RULE_KEYS)) return null;
  const { action, sensitivity } = json;
  const how = str(json, "how");
  const waitSeconds = num(json, "waitSeconds");
  if (action !== void 0 && !isAction(action)) return null;
  if (json["how"] !== void 0 && how === void 0) return null;
  if (json["waitSeconds"] !== void 0 && waitSeconds === void 0) return null;
  if (sensitivity !== void 0 && !isSensitivity(sensitivity)) return null;
  const id = str(json, "id");
  const when = str(json, "when");
  const enabled = bool(json, "enabled");
  const note = str(json, "note");
  if (id === void 0 || when === void 0 || enabled === void 0) return null;
  if (json["note"] !== void 0 && note === void 0) return null;
  return {
    id,
    when,
    enabled,
    ...note === void 0 ? {} : { note },
    ...action === void 0 ? {} : { action },
    ...how === void 0 ? {} : { how },
    ...waitSeconds === void 0 ? {} : { waitSeconds },
    ...sensitivity === void 0 ? {} : { sensitivity }
  };
}
function parseAutoRuleChange(json) {
  if (!isRecord(json)) return null;
  const { kind, scope } = json;
  if (!isKind(kind) || !isScope(scope) || !hasOnly(json, CHANGE_KEYS[kind])) return null;
  if (kind === "add") {
    const rule = parseNewRule(json["rule"]);
    return rule === null ? null : { kind, scope, rule };
  }
  const id = str(json, "id");
  if (id === void 0) return null;
  if (kind === "delete") return { kind, scope, id };
  if (kind === "edit") {
    const set2 = parsePatch(json["set"]);
    return set2 === null ? null : { kind, scope, id, set: set2 };
  }
  const { to } = json;
  if (!isScope(to) || to === scope) return null;
  if (json["set"] === void 0) return { kind, scope, id, to };
  const set = parsePatch(json["set"]);
  return set === null ? null : { kind, scope, id, to, set };
}
function parseRuleView(json) {
  if (!isRecord(json)) return null;
  const id = str(json, "id");
  const when = str(json, "when");
  const enabled = bool(json, "enabled");
  const status = str(json, "status");
  const complete = bool(json, "complete");
  const note = str(json, "note");
  const createdAt = str(json, "createdAt");
  const updatedAt = str(json, "updatedAt");
  const how = str(json, "how");
  const { action, by, waitSeconds, sensitivity } = json;
  if (id === void 0 || when === void 0 || !isAction(action) || enabled === void 0) return null;
  if (action === "decide" ? how === void 0 : json["how"] !== void 0) return null;
  if (waitSeconds !== void 0 && !isWaitSeconds(waitSeconds)) return null;
  if (sensitivity !== void 0 && !isSensitivity(sensitivity)) return null;
  if (status === void 0 || !isRuleStatus(status) || complete === void 0) return null;
  if (by !== void 0 && !isScope(by)) return null;
  if (json["note"] !== void 0 && note === void 0) return null;
  if (json["createdAt"] !== void 0 && createdAt === void 0) return null;
  if (json["updatedAt"] !== void 0 && updatedAt === void 0) return null;
  return {
    id,
    when,
    action,
    ...how === void 0 ? {} : { how },
    ...waitSeconds === void 0 ? {} : { waitSeconds },
    ...sensitivity === void 0 ? {} : { sensitivity },
    enabled,
    ...note === void 0 ? {} : { note },
    ...createdAt === void 0 ? {} : { createdAt },
    ...updatedAt === void 0 ? {} : { updatedAt },
    status,
    ...by === void 0 ? {} : { by },
    complete
  };
}
function parseFileView(json) {
  if (!isRecord(json)) return null;
  const { scope, state, hash: hash2 } = json;
  const path = str(json, "path");
  const trusted = bool(json, "trusted");
  const gitIgnored = bool(json, "gitIgnored");
  const rules = listOf(json["rules"], parseRuleView);
  const unreadable = num(json, "unreadable");
  if (!isScope(scope) || path === void 0 || state !== "missing" && state !== "ok" && state !== "bad") return null;
  if (hash2 !== null && typeof hash2 !== "string" || trusted === void 0 || rules === null || unreadable === void 0) return null;
  if (json["gitIgnored"] !== void 0 && gitIgnored === void 0) return null;
  return { scope, path, state, hash: hash2, trusted, ...gitIgnored === void 0 ? {} : { gitIgnored }, rules, unreadable };
}
function parseLogView(json) {
  if (!isRecord(json)) return null;
  const at2 = num(json, "at");
  const ruleId = str(json, "ruleId");
  const { scope } = json;
  const root = str(json, "root");
  return at2 === void 0 || ruleId === void 0 || !isScope(scope) || root === void 0 ? null : { at: at2, ruleId, scope, root };
}
function parseAutoRulesView(json) {
  if (!isRecord(json)) return null;
  const root = str(json, "root");
  const engineOn = bool(json, "engineOn");
  const files = listOf(json["files"], parseFileView);
  const recent = listOf(json["recent"], parseLogView);
  return root === void 0 || engineOn === void 0 || files === null || recent === null ? null : { root, engineOn, files, recent };
}
function parseAutoChangeAnswer(json) {
  if (!isRecord(json)) return null;
  const ok = bool(json, "ok");
  const view = parseAutoRulesView(json["view"]);
  if (ok === void 0 || view === null) return null;
  if (ok) return { ok, view };
  const code = str(json, "code");
  const message = str(json, "message");
  if (code === void 0 || !isChangeCode(code) || message === void 0) return null;
  const change = num(json, "change");
  const activates = json["activates"] === void 0 ? void 0 : listOf(json["activates"], parseRef);
  const paths = json["paths"] === void 0 ? void 0 : listOf(json["paths"], text);
  if (json["change"] !== void 0 && change === void 0 || activates === null || paths === null) return null;
  return {
    ok,
    code,
    message,
    view,
    ...change === void 0 ? {} : { change },
    ...activates === void 0 ? {} : { activates },
    ...paths === void 0 ? {} : { paths }
  };
}
function drawableText(text2) {
  return text2.replace(new RegExp(HIDDEN_CHAR.source, "gu"), "\uFFFD");
}

// ../../packages/model/src/auto-card.ts
var UNDO_TEXT_MAX = PROMPT_MAX;
var ANSWER_CARDS_MAX = 3;
var QUOTE_MAX = 1800;
var ANSWER_WORDS = {
  title: "Answered for you",
  left: "Left for you",
  close: "Close",
  closeHint: "Close. The answer stays.",
  undo: "Undo",
  send: "Undo and ask me again",
  copy: "Copy the message",
  keep: "Keep the answer",
  label: "This goes to Claude. Change it if you like.",
  copyLabel: "Copy this into Claude's chat. Change it if you like.",
  copied: "Copied. Paste it into Claude's chat.",
  noCommand: "It must not start with /.",
  notSent: "Could not send. Try again.",
  notCopied: "Could not copy it.",
  undoing: "Undoing",
  undone: "Undone",
  recent: "Recent answers",
  rule: "Your rule",
  level: "Sensitivity",
  shared: "This file is shared through git."
};
var REFUSED_NOTES = {
  untrusted: "The level did not change: the rule file is not trusted.",
  gone: "The level did not change: the rule is gone or was changed.",
  inactive: "The level did not change: this rule is off, or another rule with its id is in use.",
  failed: "The level did not change: the rule file could not be written."
};
var AGENT_STOP_NOTE = "Sensitivity does not change this.";
function safeWords(text2) {
  return text2.trim().split(/\r?\n/).map(drawableText).join("\n").replace(/["\u201C-\u201F]/g, "'").replace(/@(?=\S)/g, "@ ");
}
function quote(text2) {
  const safe = safeWords(text2);
  return `"${safe.length > QUOTE_MAX ? `${safe.slice(0, QUOTE_MAX).replace(/[\uD800-\uDBFF]$/, "")}\u2026` : safe}"`;
}
function undoText(question, answer) {
  return `Stop. I do not agree with this answer: ${quote(answer)} (question: ${quote(question)}).
Undo the work that used it. Tell me if something cannot be undone.
Then ask me the question again.`;
}
function isUndoText(text2) {
  const start = text2.trimStart();
  return start !== "" && !start.startsWith("/") && !isTaskNotification(start) && text2.length <= UNDO_TEXT_MAX;
}
function answeredItems({ autoContinues = [] }) {
  const newest = autoContinues.toReversed();
  const cards = newest.filter((item) => item.id !== void 0).filter((item) => item.closed !== true && item.undone !== true).slice(0, ANSWER_CARDS_MAX);
  return { cards, recent: newest.filter((item) => !cards.some(({ id }) => id === item.id)) };
}
function answerReason({ why, ruleId }) {
  const said = why.trim();
  const end = said === "" || /[.!?]$/.test(said) ? "" : ".";
  return `${said}${end} Your rule: ${ruleId}.`.trimStart();
}
function answerProgress(session, item) {
  if (session.failReason !== void 0) return void 0;
  const { autoContinues = [], autoSincePrompt = 0 } = session;
  const older = autoContinues.length - autoContinues.findIndex(({ id }) => id === item.id) > autoSincePrompt;
  const finished = older || session.stoppedAt !== void 0 || session.endedAt !== void 0 || (session.turnStartedAt ?? 0) > item.at;
  return finished ? "Claude finished the work" : "Claude goes on with it";
}
function undoWay({ undoReady, closedAt }, item) {
  if (closedAt !== void 0 || item.id === void 0 || item.undoing === true || item.undone === true) return void 0;
  return undoReady === true ? "send" : "copy";
}
function undoingText({ answer }) {
  return `Claude is undoing the work that used "${answer}"`;
}
function levelView(ruleId, { scope, sensitivity, levelRefused }) {
  return {
    ...scope === void 0 || sensitivity === void 0 ? {} : { ruleId, scope, sensitivity: isSensitivity(sensitivity) ? sensitivity : "strict" },
    ...levelRefused === void 0 ? {} : { levelNote: REFUSED_NOTES[levelRefused] }
  };
}
function levelLine({ state, ruleId, sensitivity }) {
  if (ruleId === void 0 || sensitivity === void 0) return void 0;
  const level = `${ANSWER_WORDS.level}: ${SENSITIVITY_WORDS[sensitivity].name}`;
  return state === "stopped" ? `${ANSWER_WORDS.rule}: ${ruleId} \xB7 ${level}` : level;
}
function stopView(item) {
  const { id, at: at2, question, stop } = item;
  const view = { id, at: at2, question, answer: "", state: "stopped", status: "" };
  if (stop.by === "agent") return { ...view, reason: stop.why, levelNote: AGENT_STOP_NOTE };
  return { ...view, reason: `Stopped by the word "${drawableText(stop.word)}".`, ...levelView(stop.ruleId, item) };
}
function answerView(session, item) {
  const { at: at2, question } = item;
  if (item.id === void 0) return { at: at2, question, answer: "", reason: answerReason({ why: "", ruleId: item.ruleId }), state: "given", status: "" };
  const view = { id: item.id, at: at2, question, answer: item.answer, reason: answerReason(item), ...levelView(item.ruleId, item) };
  if (item.undone === true) return { ...view, state: "undone", status: ANSWER_WORDS.undone };
  if (item.undoing === true) return { ...view, state: "undoing", status: undoingText(item) };
  const undo = undoWay(session, item);
  return { ...view, state: "given", status: answerProgress(session, item) ?? "", ...undo === void 0 ? {} : { undo, undoText: undoText(question, item.answer) } };
}
var newestFirst = (a, b) => b.at - a.at;
function answerViews(session) {
  const { cards, recent } = answeredItems(session);
  const view = (item) => answerView(session, item);
  const stops = (session.autoStops ?? []).toReversed();
  const hasCard = ({ stop, closed }) => stop.by === "word" && closed !== true;
  const open = [...cards.map(view), ...stops.filter(hasCard).map(stopView)].sort(newestFirst);
  const others = [...open.slice(ANSWER_CARDS_MAX), ...recent.map(view), ...stops.filter((stop) => !hasCard(stop)).map(stopView)];
  return { cards: open.slice(0, ANSWER_CARDS_MAX), recent: others.sort(newestFirst) };
}
function answerBoard(sessions) {
  const newest = (a, b) => b.view.at - a.view.at;
  const all = sessions.map((session) => {
    const { cards: cards2, recent } = answerViews(session);
    const { id, sessionId, name } = session;
    const place = (view) => ({ key: `${id} ${view.id ?? `at ${String(view.at)}`}`, sessionId, name, view });
    return { id, cards: cards2.map(place), recent: recent.map(place) };
  });
  const cards = all.flatMap((of) => of.cards).sort(newest).slice(0, ANSWER_CARDS_MAX);
  return {
    cards,
    recentOf: (id) => all.filter((of) => of.id === id).flatMap((of) => [...of.cards.filter((answer) => !cards.includes(answer)), ...of.recent]).sort(newest)
  };
}
var REFUSALS = ["untrusted", "gone", "inactive", "failed"];
function parseLevel(value) {
  const scope = AUTO_SCOPES.find((known) => known === value["scope"]);
  const { sensitivity } = value;
  const levelRefused = REFUSALS.find((known) => known === value["levelRefused"]);
  return {
    ...scope === void 0 ? {} : { scope },
    ...sensitivity === void 0 ? {} : { sensitivity: isSensitivity(sensitivity) ? sensitivity : "strict" },
    ...levelRefused === void 0 ? {} : { levelRefused }
  };
}
function parseReason(value) {
  if (!isRecord(value)) return null;
  const word = str(value, "word");
  const ruleId = str(value, "ruleId");
  const why = str(value, "why");
  if (value["by"] === "word") return word === void 0 || ruleId === void 0 ? null : { by: "word", word, ruleId };
  return value["by"] === "agent" && why !== void 0 ? { by: "agent", why } : null;
}
function parseStop(value) {
  if (!isRecord(value)) return null;
  const id = str(value, "id") ?? "";
  const at2 = num(value, "at");
  const question = str(value, "question");
  const stop = parseReason(value["stop"]);
  if (id === "" || at2 === void 0 || question === void 0 || stop === null) return null;
  return { id, at: at2, question, stop, ...parseLevel(value), ...value["closed"] === true ? { closed: true } : {} };
}
var listOf2 = (value) => Array.isArray(value) ? value : [];
function parseItem(value) {
  if (!isRecord(value)) return null;
  const at2 = num(value, "at");
  const ruleId = str(value, "ruleId");
  const question = str(value, "question");
  if (at2 === void 0 || ruleId === void 0 || question === void 0) return null;
  const id = str(value, "id");
  const answer = str(value, "answer");
  const why = str(value, "why");
  if (id === void 0 || id === "" || answer === void 0 || why === void 0) return { at: at2, ruleId, question };
  return { at: at2, ruleId, question, id, answer, why, ...parseLevel(value), ...value["closed"] === true ? { closed: true } : {}, ...value["undoing"] === true ? { undoing: true } : {}, ...value["undone"] === true ? { undone: true } : {} };
}
function parseAnswerSession(value) {
  if (!isRecord(value) || str(value, "kind") !== "session") return null;
  const id = str(value, "id");
  const sessionId = str(value, "sessionId");
  const name = str(value, "name");
  if (id === void 0 || sessionId === void 0 || name === void 0) return null;
  const numbers = { stoppedAt: num(value, "stoppedAt"), endedAt: num(value, "endedAt"), closedAt: num(value, "closedAt"), turnStartedAt: num(value, "turnStartedAt"), autoSincePrompt: num(value, "autoSincePrompt") };
  const failReason = str(value, "failReason");
  return {
    id,
    sessionId,
    name,
    autoContinues: listOf2(value["autoContinues"]).flatMap((item) => parseItem(item) ?? []),
    autoStops: listOf2(value["autoStops"]).flatMap((item) => parseStop(item) ?? []),
    ...Object.fromEntries(Object.entries(numbers).filter(([, n]) => n !== void 0)),
    ...failReason === void 0 ? {} : { failReason },
    ...value["undoReady"] === true ? { undoReady: true } : {}
  };
}

// ../../packages/model/src/herd.ts
var QUIET_WITH_DEAD_PROCESS_MS = 10 * 6e4;
var QUIET_WITHOUT_PROCESS_MS = 60 * 6e4;
var MONITOR_SKILL = "herd:monitor";
var MONITOR_COMMAND = new RegExp(`^\\s*/${MONITOR_SKILL}(\\s|$)|<command-name>/${MONITOR_SKILL}</command-name>`);
function hasValidOptionalFields(agent) {
  if (!isRecord(agent)) return false;
  const ask = agent["ask"];
  return (agent["task"] === void 0 || typeof agent["task"] === "string") && (agent["monitorUrl"] === void 0 || typeof agent["monitorUrl"] === "string") && (agent["taskGuide"] === void 0 || agent["taskGuide"] === true) && (ask === void 0 || isRecord(ask) && typeof ask["id"] === "string");
}
function isHerdState(value) {
  return isRecord(value) && isRecord(value["agents"]) && Object.values(value["agents"]).every(hasValidOptionalFields) && Array.isArray(value["history"]) && value["history"].every(hasValidOptionalFields) && isRecord(value["today"]) && isRecord(value["sources"]) && isRecord(value["pids"]) && isRecord(value["turnEnded"]) && isRecord(value["kinds"]);
}

// ../../packages/model/src/view.ts
var ORDERS = [
  { id: "needs", label: "Needs you first" },
  { id: "near", label: "Near done first" },
  { id: "started", label: "Started first" },
  { id: "active", label: "Latest activity" }
];
var WINDOWS = [
  { id: "5m", label: "5m", ms: 5 * 6e4 },
  { id: "15m", label: "15m", ms: 15 * 6e4 },
  { id: "1h", label: "1h", ms: 36e5 },
  { id: "4h", label: "4h", ms: 4 * 36e5 },
  { id: "24h", label: "24h", ms: 24 * 36e5 },
  { id: "7d", label: "7d", ms: 7 * 24 * 36e5 },
  { id: "all", label: "Any time", ms: void 0 }
];
function activityAt(agent) {
  return agent.waitingSince === void 0 ? agent.lastStepAt : Math.max(agent.lastStepAt, agent.waitingSince);
}
var TONE_TO_MS = 4 * 36e5;
var SHIPPED_LINGER_MS = 4e3;
var FAILED_LINGER_MS = 6e4;
var AVATARS = {
  explore: "\u{1F52D}",
  "test-writer": "\u{1F9EA}",
  "security-review": "\u{1F6E1}\uFE0F",
  "code-reviewer": "\u{1F453}",
  plan: "\u{1F5FA}\uFE0F",
  "docs-writer": "\u{1F4DD}"
};
var REPO_COLOURS = ["#c4a7ff", "#7ee0c8", "#f4d35e", "#8ab4f8", "#f28b82", "#a8dab5", "#fdcfe8", "#fbbc04"];
function hash(text2) {
  let h = 0;
  for (const ch of text2) h = h * 31 + (ch.codePointAt(0) ?? 0) >>> 0;
  return h;
}
function avatarFor(agent) {
  if (agent.kind === "session") {
    const letter = (agent.repo.name.at(0) ?? "?").toUpperCase();
    return { kind: "letter", letter, colour: REPO_COLOURS[hash(agent.repo.name) % REPO_COLOURS.length] ?? REPO_COLOURS[0] };
  }
  return { kind: "emoji", emoji: AVATARS[(agent.agentType ?? agent.name).toLowerCase()] ?? "\u{1F916}" };
}
function formatElapsed(ms) {
  return formatSince(ms);
}
function nowText(agent, state, nowMs) {
  switch (state) {
    case "needs-you":
      return `Waiting ${formatSince(nowMs - (agent.waitingSince ?? agent.lastStepAt))} \xB7 ${agent.question ?? ROW_WORDS.waiting}`;
    case "quiet": {
      const quiet = formatSince(nowMs - agent.lastStepAt);
      return agent.currentStep === void 0 ? quiet : `${agent.currentStep} \xB7 ${quiet}`;
    }
    case "idle":
      return "Idle \xB7 waiting for your prompt";
    case "shipped":
      return "\u2713 shipped";
    case "failed":
      return `\u2715 ${agent.failReason ?? "failed"}`;
    case "near":
    case "running":
      return agent.currentStep ?? "busy";
  }
}
function headLineNow(r) {
  return r.state === "quiet" ? r.agent.currentStep ?? "" : r.now;
}
var RANK = { "needs-you": 0, failed: 1, quiet: 2, near: 3, running: 4, idle: 5, shipped: 6 };
function ratio(agent) {
  const t = agent.tasks;
  return t === void 0 || t.total === 0 ? -1 : t.done / t.total;
}
function compare(order) {
  const tie = (a, b) => a.agent.startedAt - b.agent.startedAt || (a.agent.id < b.agent.id ? -1 : a.agent.id > b.agent.id ? 1 : 0);
  const byOrder = (a, b) => {
    switch (order) {
      case "needs":
        return RANK[a.state] - RANK[b.state];
      case "near":
        return Number(b.state === "near") - Number(a.state === "near") || ratio(b.agent) - ratio(a.agent);
      case "started":
        return 0;
      case "active":
        return b.agent.lastStepAt - a.agent.lastStepAt;
    }
  };
  return (a, b) => Number(b.pinned) - Number(a.pinned) || byOrder(a, b) || tie(a, b);
}
function isIdle(state, agent) {
  const { endedAt } = agent;
  if (endedAt === void 0 || agent.closedAt !== void 0 || agent.failReason !== void 0 || state.pids[agent.id] === void 0) return false;
  return !state.history.some((h) => h.id === agent.id && (h.endedAt ?? 0) > endedAt);
}
function lingering(state, nowMs) {
  return state.history.filter((a) => {
    if (a.endedAt === void 0) return false;
    if (isIdle(state, a)) return true;
    const age = nowMs - a.endedAt;
    return age >= 0 && age < (a.failReason === void 0 ? SHIPPED_LINGER_MS : FAILED_LINGER_MS);
  });
}
function buildView(state, options, nowMs) {
  const settings = options.settings ?? DEFAULT_STATE_SETTINGS;
  const running = Object.values(state.agents);
  const all = [...running, ...lingering(state, nowMs)];
  const sessionName = (id) => all.find((a) => a.id === id && a.kind === "session")?.name;
  const sort = compare(options.order);
  const ribbon = (agent, subagents = []) => {
    const s = deriveState(agent, nowMs, settings, state.pids[agent.id] !== void 0);
    return {
      agent,
      state: s,
      avatar: avatarFor(agent),
      now: nowText(agent, s, nowMs),
      elapsed: formatElapsed((agent.endedAt ?? nowMs) - agent.startedAt),
      pinned: options.pinned.has(agent.id),
      subagents
    };
  };
  const words = options.filter.trim().toLowerCase().split(/\s+/).filter((w) => w !== "");
  const matches = (agent) => {
    if (words.length === 0) return true;
    const hay = [agent.name, agent.repo.name, agent.place.name, agent.currentStep ?? "", agent.question ?? "", sessionName(agent.sessionId) ?? ""].join("\n").toLowerCase();
    return words.every((w) => hay.includes(w));
  };
  const archivedEntries = options.archived ?? {};
  const isArchived = (agent) => {
    const entry = archivedEntries[agent.sessionId];
    if (entry === void 0) return false;
    const latest = Math.max(...all.filter((a) => a.sessionId === agent.sessionId).map(activityAt));
    return latest <= entry.activityAt;
  };
  let ribbons = all.filter((a) => a.kind === "session").map((s) => ribbon(s, all.filter((a) => a.kind === "subagent" && a.sessionId === s.id).map((a) => ribbon(a)).sort(sort)));
  ribbons = ribbons.filter((r) => matches(r.agent) || r.subagents.some((sub) => matches(sub.agent))).sort(sort);
  const archived = ribbons.filter((r) => isArchived(r.agent)).sort((a, b) => (archivedEntries[b.agent.sessionId]?.at ?? 0) - (archivedEntries[a.agent.sessionId]?.at ?? 0));
  ribbons = ribbons.filter((r) => !isArchived(r.agent));
  const windowMs = options.activeWithinMs;
  const latestOf = (r) => Math.max(activityAt(r.agent), ...r.subagents.map((x) => activityAt(x.agent)));
  const inWindow = (r) => windowMs === void 0 || r.state === "needs-you" || r.state === "idle" || r.subagents.some((x) => x.state === "needs-you") || nowMs - latestOf(r) <= windowMs;
  const before = ribbons.length;
  ribbons = ribbons.filter(inWindow);
  const hidden = before - ribbons.length;
  const open = running.filter((a) => !isArchived(a));
  const live = open.map((a) => deriveState(a, nowMs, settings));
  const runningCount = (states) => states.filter((s) => s !== "shipped" && s !== "failed" && s !== "idle").length;
  const needsCount = (states) => states.filter((s) => s === "needs-you").length;
  let groups;
  if (options.grouping === "flat") {
    groups = [{ repo: "", root: "", ribbons, running: runningCount(live), needsYou: needsCount(live) }];
  } else {
    const byRepo = /* @__PURE__ */ new Map();
    for (const r of ribbons) byRepo.set(r.agent.repo.name, [...byRepo.get(r.agent.repo.name) ?? [], r]);
    groups = [...byRepo.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([repo, list]) => {
      const states = open.filter((a) => a.repo.name === repo).map((a) => deriveState(a, nowMs, settings));
      return { repo, root: list[0]?.agent.repo.root ?? "", ribbons: list, running: runningCount(states), needsYou: needsCount(states) };
    });
  }
  const ended = state.today.shipped + state.today.failed;
  return {
    groups,
    needsYou: open.filter((a) => deriveState(a, nowMs, settings) === "needs-you").map((a) => ribbon(a)).sort(compare("started")),
    counts: {
      running: runningCount(live),
      needsYou: needsCount(live),
      shipped: state.today.shipped,
      failed: state.today.failed,
      successPercent: ended === 0 ? null : Math.round(state.today.shipped / ended * 100)
    },
    hidden,
    archived
  };
}

// ../../packages/model/src/parse-agent.ts
function taskState(value) {
  return TASK_STATES.find((state) => state === value);
}
function parseStates(value) {
  const out = [];
  if (!Array.isArray(value)) return out;
  const items = value;
  for (const item of items) {
    if (!Array.isArray(item) || item.length !== 2) continue;
    const pair = item;
    const minute = pair[0];
    const state = taskState(typeof pair[1] === "string" ? pair[1] : void 0);
    if (typeof minute === "number" && Number.isFinite(minute) && state !== void 0) out.push([minute, state]);
  }
  return out.slice(-MAX_RUNS);
}
function parseTask(value) {
  if (!isRecord(value)) return void 0;
  const id = str(value, "id");
  const state = taskState(str(value, "state"));
  const since = num(value, "since");
  const reviewRounds = num(value, "reviewRounds");
  if (id === void 0 || state === void 0 || since === void 0 || reviewRounds === void 0) return void 0;
  const subject = str(value, "subject");
  const doneAt = num(value, "doneAt");
  const startedAt = num(value, "startedAt");
  const endedAt = num(value, "endedAt");
  const note = str(value, "note");
  const blockedReason = str(value, "blockedReason");
  const work = value["work"] === void 0 ? void 0 : parseRuns(value["work"]).slice(-MAX_RUNS);
  const states = value["states"] === void 0 ? void 0 : parseStates(value["states"]);
  return {
    id,
    state,
    since,
    reviewRounds,
    ...subject === void 0 ? {} : { subject },
    ...doneAt === void 0 ? {} : { doneAt },
    ...startedAt === void 0 ? {} : { startedAt },
    ...endedAt === void 0 ? {} : { endedAt },
    ...note === void 0 ? {} : { note },
    ...blockedReason === void 0 ? {} : { blockedReason },
    ...work === void 0 ? {} : { work },
    ...states === void 0 ? {} : { states }
  };
}
function parseTaskList(value) {
  return value.flatMap((row) => parseTask(row) ?? []);
}
function parseRun(value) {
  if (!Array.isArray(value) || value.length !== 2) return void 0;
  const pair = value;
  const first = pair[0];
  const last = pair[1];
  return typeof first === "number" && typeof last === "number" && Number.isFinite(first) && Number.isFinite(last) && first <= last ? [first, last] : void 0;
}
function parseRuns(value) {
  const runs = [];
  if (!Array.isArray(value)) return runs;
  const items = value;
  for (const item of items) {
    const run = parseRun(item);
    if (run !== void 0) runs.push(run);
  }
  return runs;
}
function parseKinds(value) {
  const kinds = {};
  if (!isRecord(value)) return kinds;
  for (const kind of TOOL_KINDS) {
    const count = num(value, kind);
    if (count !== void 0 && count > 0) kinds[kind] = count;
  }
  return kinds;
}
function parseDetail(value) {
  if (!isRecord(value)) return void 0;
  const minute = num(value, "minute");
  const agents = num(value, "agents");
  if (minute === void 0 || agents === void 0 || agents < 0) return void 0;
  return { minute, kinds: parseKinds(value["kinds"]), agents };
}
function parseDetails(value) {
  if (!Array.isArray(value)) return [];
  const items = value;
  return items.flatMap((item) => parseDetail(item) ?? []).sort((a, b) => a.minute - b.minute).slice(-MAX_RUNS);
}
function parseTimeline(value) {
  if (!isRecord(value)) return void 0;
  const base = { working: parseRuns(value["working"]), waiting: parseRuns(value["waiting"]) };
  return value["detail"] === void 0 ? base : { ...base, detail: parseDetails(value["detail"]) };
}
function parseAgent(value) {
  if (!isRecord(value)) return null;
  const id = str(value, "id");
  const sessionId = str(value, "sessionId");
  const name = str(value, "name");
  const kind = str(value, "kind");
  const repo = value["repo"];
  const place = value["place"];
  const startedAt = num(value, "startedAt");
  const lastStepAt = num(value, "lastStepAt");
  const steps = value["recentSteps"];
  if (id === void 0 || sessionId === void 0 || name === void 0 || kind !== "session" && kind !== "subagent") return null;
  if (!isRecord(repo) || str(repo, "name") === void 0 || str(repo, "root") === void 0) return null;
  if (!isRecord(place) || str(place, "path") === void 0 || str(place, "name") === void 0) return null;
  if (startedAt === void 0 || lastStepAt === void 0 || !Array.isArray(steps) || !steps.every((x) => typeof x === "string")) return null;
  const placeKind = str(place, "kind") === "worktree" ? "worktree" : "branch";
  const tasks = value["tasks"];
  const done = isRecord(tasks) ? num(tasks, "done") : void 0;
  const total = isRecord(tasks) ? num(tasks, "total") : void 0;
  const taskListRaw = value["taskList"];
  const taskList = Array.isArray(taskListRaw) ? parseTaskList(taskListRaw) : void 0;
  const timeline = parseTimeline(value["timeline"]);
  const commits = num(value, "commits");
  const optional = {
    agentType: str(value, "agentType"),
    cwd: str(value, "cwd"),
    endedAt: num(value, "endedAt"),
    currentStep: str(value, "currentStep"),
    question: str(value, "question"),
    waitingSince: num(value, "waitingSince"),
    tokens: num(value, "tokens"),
    model: str(value, "model"),
    failReason: str(value, "failReason"),
    closedAt: num(value, "closedAt"),
    taskList,
    timeline,
    commits: commits !== void 0 && commits >= 0 ? commits : void 0
  };
  return {
    ...Object.fromEntries(Object.entries(optional).filter(([, v]) => v !== void 0)),
    ...done === void 0 || total === void 0 ? {} : { tasks: { done, total } },
    id,
    sessionId,
    name,
    startedAt,
    lastStepAt,
    kind,
    repo: { name: str(repo, "name") ?? "", root: str(repo, "root") ?? "" },
    place: { kind: placeKind, name: str(place, "name") ?? "", path: str(place, "path") ?? "" },
    toolCalls: num(value, "toolCalls") ?? 0,
    errors: num(value, "errors") ?? 0,
    recentSteps: steps,
    activity: []
  };
}
function parseLink(value) {
  if (!isRecord(value)) return void 0;
  const taskId = str(value, "taskId");
  const by = str(value, "by");
  return taskId !== void 0 && (by === "tag" || by === "guess") ? { taskId, by } : void 0;
}
function jobState(value) {
  return value === "running" || value === "done" || value === "failed" || value === "stopped" ? value : void 0;
}
function parseJob(value) {
  if (!isRecord(value)) return void 0;
  const toolUseId = str(value, "toolUseId");
  const label = str(value, "label");
  const startedAt = num(value, "startedAt");
  const state = jobState(str(value, "state"));
  if (toolUseId === void 0 || label === void 0 || startedAt === void 0 || state === void 0) return void 0;
  const jobId = str(value, "jobId");
  const link = parseLink(value["link"]);
  const endedAt = num(value, "endedAt");
  const exitCode = num(value, "exitCode");
  return {
    toolUseId,
    label,
    startedAt,
    state,
    ...jobId === void 0 ? {} : { jobId },
    ...link === void 0 ? {} : { link },
    ...endedAt === void 0 ? {} : { endedAt },
    ...exitCode === void 0 ? {} : { exitCode }
  };
}
function parseSnapshotAgent(value) {
  const agent = parseAgent(value);
  if (agent === null || !isRecord(value)) return null;
  const description = str(value, "description");
  const link = parseLink(value["link"]);
  const rawJobs = value["shellJobs"];
  const shellJobs = Array.isArray(rawJobs) ? rawJobs.flatMap((job) => parseJob(job) ?? []) : void 0;
  return {
    ...agent,
    ...description === void 0 ? {} : { description },
    ...link === void 0 ? {} : { link },
    ...shellJobs === void 0 ? {} : { shellJobs }
  };
}

// ../../packages/model/src/mod-view.ts
var MIN_PROTOCOL = 3;
function modView(snapshot, ui, nowMs) {
  if (!isRecord(snapshot)) return { error: "the Herd service sent no data" };
  const protocol = num(snapshot, "protocol") ?? 0;
  if (protocol < MIN_PROTOCOL) return { error: "the running Herd service is too old" };
  const state = snapshot["state"];
  if (!isHerdState(state)) return { error: "the Herd service sent data this mod cannot read" };
  const view = buildView(state, { grouping: ui.grouping ?? "repo", order: ui.order, filter: "", pinned: /* @__PURE__ */ new Set() }, nowMs);
  const badge = badgeStats(state, parseDays(snapshot["days"]), nowMs, "calendar");
  const c = view.counts;
  const badgeLine = `agents | ${String(c.running)} running | ${String(c.shipped)} shipped${c.failed > 0 ? ` | ${String(c.failed)} \u2715` : ""}`;
  return { needsYou: view.needsYou, ribbons: view.groups.flatMap((g) => g.ribbons), groups: view.groups, counts: c, badge, badgeLine };
}

// ../../packages/model/src/monitor-url.ts
var MAX_LENGTH = 512;
var PATH = /^\/(artifact|artifacts|public\/artifacts)\/[A-Za-z0-9_-]+\/?$/;
function isMonitorUrl(url) {
  if (url.length > MAX_LENGTH) return false;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return parsed.protocol === "https:" && parsed.hostname === "claude.ai" && parsed.username === "" && parsed.password === "" && parsed.port === "" && PATH.test(parsed.pathname);
}

// ../../packages/model/src/task-picture.ts
var NO_GROUP = "Tasks";
var WORKING = ["running", "review", "fixing"];
var groupOf = (task) => splitSubject(task.subject ?? "").group ?? NO_GROUP;
function fromJob(job) {
  return {
    id: job.jobId ?? job.toolUseId,
    kind: "shell",
    label: job.label,
    state: job.state,
    guessed: job.link?.by === "guess",
    startedAt: job.startedAt,
    ...job.endedAt === void 0 ? {} : { endedAt: job.endedAt },
    ...job.exitCode === void 0 ? {} : { exitCode: job.exitCode }
  };
}
function fromSubagent(agent) {
  const state = agent.endedAt === void 0 ? "running" : agent.failReason === void 0 ? "done" : "failed";
  return {
    id: agent.id,
    kind: "agent",
    label: agent.description ?? agent.name,
    state,
    guessed: agent.link?.by === "guess",
    startedAt: agent.startedAt,
    ...agent.endedAt === void 0 ? {} : { endedAt: agent.endedAt }
  };
}
function split(agents) {
  const sorted = [...agents].sort((a, b) => a.startedAt - b.startedAt);
  return { running: sorted.filter((a) => a.state === "running"), finished: sorted.filter((a) => a.state !== "running") };
}
function currentGroup(tasks) {
  const newest = (rows, at2) => rows.reduce((best, row) => best === void 0 || at2(row) > at2(best) ? row : best, void 0);
  const working = newest(tasks.filter((task) => WORKING.includes(task.state)), (task) => task.startedAt ?? task.since);
  const found = working ?? newest(tasks, (task) => task.since);
  return found === void 0 ? void 0 : groupOf(found);
}
function bandTasks(tasks) {
  const current = currentGroup(tasks);
  const inGroup = tasks.filter((task) => groupOf(task) === current);
  const grouped = inGroup.some((task) => splitSubject(task.subject ?? "").group !== void 0);
  return {
    ...current !== void 0 && grouped ? { milestone: { name: current, done: inGroup.filter((task) => isFinished(task.state)).length, total: inGroup.length } } : {},
    working: tasks.filter((task) => WORKING.includes(task.state)).map((task) => ({ id: task.id, state: task.state })),
    blocked: tasks.filter((task) => task.state === "blocked").map((task) => task.id)
  };
}
function taskPicture(session, subagents) {
  const tasks = session.taskList ?? [];
  const agents = [...(session.shellJobs ?? []).map((job) => ({ agent: fromJob(job), link: job.link })), ...subagents.map((agent) => ({ agent: fromSubagent(agent), link: agent.link }))];
  const known = new Set(tasks.map((task) => task.id));
  const byTask = /* @__PURE__ */ new Map();
  const unlinked = [];
  for (const { agent, link } of agents) {
    if (link === void 0 || !known.has(link.taskId)) unlinked.push(agent);
    else byTask.set(link.taskId, [...byTask.get(link.taskId) ?? [], agent]);
  }
  const live = session.endedAt === void 0;
  const groups = /* @__PURE__ */ new Map();
  for (const task of tasks) {
    const name = groupOf(task);
    const row = { task, title: splitSubject(task.subject ?? task.id).title, main: live && WORKING.includes(task.state), ...split(byTask.get(task.id) ?? []) };
    groups.set(name, [...groups.get(name) ?? [], row]);
  }
  const current = currentGroup(tasks);
  const milestones = [];
  const earlier = [];
  for (const [name, rows] of groups) {
    const done = rows.filter((row) => isFinished(row.task.state)).length;
    const hasRunning = rows.some((row) => row.running.length > 0);
    if (name !== current && done === rows.length && !hasRunning) {
      earlier.push({ name, done, total: rows.length });
      continue;
    }
    const counts = { done: 0, skipped: 0, running: 0, review: 0, fixing: 0, blocked: 0, failed: 0, pending: 0 };
    for (const row of rows) counts[row.task.state] += 1;
    milestones.push({ name, tasks: rows, done, total: rows.length, counts });
  }
  earlier.push(...(session.pastGroups ?? []).filter((group) => !groups.has(group.name)));
  const all = agents.map(({ agent }) => agent);
  return {
    milestones,
    ...current === void 0 ? {} : { current },
    earlier,
    unlinked: split(unlinked),
    workingCount: all.filter((agent) => agent.state === "running").length
  };
}

// ../../packages/model/src/price.ts
var blend = (inputPerM, outputPerM) => (3 * inputPerM + outputPerM) / 4 / 1e6;
var RATES = [
  ["opus-5-5", blend(4, 20)],
  ["opus", blend(5, 25)],
  // Opus 5 and 4.x
  ["sonnet-4", blend(3, 15)],
  ["sonnet", blend(2, 10)],
  // Sonnet 5 and 5.5
  ["haiku-4", blend(1, 5)],
  ["haiku", blend(0.1, 0.5)]
  // Haiku 5.5
];
function estimateCost(model, tokens) {
  if (model === void 0 || tokens === void 0) return void 0;
  const name = model.toLowerCase();
  const rate = RATES.find(([match]) => name.includes(match));
  return rate === void 0 ? void 0 : tokens * rate[1];
}

// ../../packages/model/src/summary.ts
function formatTokens(n) {
  const trim = (value) => value.toFixed(1).replace(/\.0$/, "");
  if (n >= 1e6) return `${trim(n / 1e6)} M`;
  if (n >= 1e5) return `${String(Math.round(n / 1e3))} k`;
  if (n >= 1e3) return `${trim(n / 1e3)} k`;
  return String(n);
}
function mergeRuns(runs) {
  const sorted = runs.filter(([first, last]) => first <= last).sort((a, b) => a[0] - b[0]);
  return sorted.reduce((out, run) => {
    const prev = out[out.length - 1];
    if (prev !== void 0 && run[0] <= prev[1] + 1) return [...out.slice(0, -1), [prev[0], Math.max(prev[1], run[1])]];
    return [...out, run];
  }, []);
}
function groupTasks(list) {
  const groups = [];
  for (const t of list) {
    const name = splitSubject(t.subject ?? "").group;
    const found = groups.find((g) => g.name === name);
    if (found === void 0) groups.push({ ...name === void 0 ? {} : { name }, tasks: [t] });
    else found.tasks.push(t);
  }
  return groups;
}
function sessionSummary(agent, subagents, nowMs) {
  const { taskList, timeline } = agent;
  if (taskList === void 0 && timeline === void 0) return null;
  const list = taskList ?? [];
  const counts = { done: 0, skipped: 0, running: 0, review: 0, fixing: 0, blocked: 0, failed: 0, pending: 0 };
  for (const t of list) counts[t.state] += 1;
  const { done, total } = taskCounts(list);
  const tasks = [...list.filter((t) => !isFinished(t.state)), ...list.filter((t) => isFinished(t.state))];
  const doneTimes = list.flatMap((t) => t.doneAt === void 0 ? [] : [t.doneAt]);
  const endMs = agent.endedAt ?? nowMs;
  const durationMs = Math.max(0, endMs - agent.startedAt);
  const startMin = minuteOf(agent.startedAt);
  const endMin = Math.max(startMin, minuteOf(endMs));
  const openWait = agent.waitingSince !== void 0 && agent.endedAt === void 0 ? [[minuteOf(agent.waitingSince), endMin]] : [];
  const waiting = mergeRuns([...timeline?.waiting ?? [], ...openWait]);
  const waitedMinutes = waiting.reduce((sum, [a, b]) => sum + (b - a + 1), 0);
  const cost = estimateCost(agent.model, agent.tokens);
  const groups = groupTasks(list).map((g) => ({
    ...g.name === void 0 ? {} : { name: g.name },
    tasks: g.tasks,
    ...taskCounts(g.tasks)
  }));
  return {
    counts,
    total,
    done,
    pct: total === 0 ? 0 : Math.round(done / total * 100),
    tasks,
    groups,
    durationMs,
    picture: taskPicture(agent, subagents),
    kpis: {
      waitedMs: waitedMinutes * MS_PER_MINUTE,
      subagents: subagents.filter((a) => a.endedAt === void 0).length,
      ...agent.tokens === void 0 ? {} : { tokens: agent.tokens },
      ...cost === void 0 ? {} : { cost },
      ...agent.commits === void 0 ? {} : { commits: agent.commits },
      ...doneTimes.length === 0 ? {} : { lastDoneAt: Math.max(...doneTimes) }
    }
  };
}
function stateBarCells(s, cells) {
  const n = Math.max(0, Math.floor(cells));
  const filled = s.total === 0 ? 0 : Math.round(s.done / s.total * n);
  return { filled, empty: n - filled };
}
function kpiLine(s, nowMs) {
  const { kpis } = s;
  return [
    `waited ${formatSpan(kpis.waitedMs)}`,
    plural(kpis.subagents, "subagent"),
    ...kpis.tokens === void 0 ? [] : [`${formatTokens(kpis.tokens).replace(" ", "")} tok`],
    ...kpis.commits === void 0 ? [] : [plural(kpis.commits, "commit")],
    ...kpis.lastDoneAt === void 0 ? [] : [`last done ${formatAgo(nowMs - kpis.lastDoneAt)}`]
  ].join(" \xB7 ");
}

// ../../packages/model/src/activity-chart.ts
var TASK_MAX_BARS = CHART.taskBars;
var SESSION_MAX_BARS = CHART.sessionBars;
function callsIn(d) {
  return Math.max(1, TOOL_KINDS.reduce((sum, kind) => sum + (d.kinds[kind] ?? 0), 0));
}
function levels(detail, [first, last], maxBars, toMs) {
  const size = barMinutesFor((last - first + 1) * MS_PER_MINUTE, maxBars);
  const count = Math.ceil((last - first + 1) / size);
  const firstBar = Math.max(0, count - maxBars);
  const start = first + firstBar * size;
  const calls = new Array(count - firstBar).fill(0);
  for (const d of detail) {
    if (d.minute < start || d.minute > last) continue;
    const i = Math.floor((d.minute - start) / size);
    calls[i] = (calls[i] ?? 0) + callsIn(d);
  }
  const most = Math.max(0, ...calls);
  if (most === 0) return void 0;
  return {
    // A bar with any work never reads 0: only a bar with no work is idle.
    bars: calls.map((n) => n === 0 ? 0 : Math.max(0.01, Math.round(n / most * 100) / 100)),
    barMinutes: size,
    fromMs: start * MS_PER_MINUTE,
    ...toMs === void 0 ? {} : { toMs }
  };
}
var endMinuteOf = (session, nowMs) => minuteOf(session.endedAt ?? nowMs);
function sessionActivity(session, nowMs) {
  const detail = session.timeline?.detail;
  if (detail === void 0) return void 0;
  const startMin = minuteOf(session.startedAt);
  const endMin = Math.max(startMin, endMinuteOf(session, nowMs));
  return levels(detail, [startMin, endMin], SESSION_MAX_BARS, session.endedAt);
}
function sessionMarks(session, chart, nowMs) {
  const openWait = session.waitingSince !== void 0 && session.endedAt === void 0 ? [[minuteOf(session.waitingSince), endMinuteOf(session, nowMs)]] : [];
  const waits = [...session.timeline?.waiting ?? [], ...openWait];
  const detail = session.timeline?.detail ?? [];
  const startMin = minuteOf(chart.fromMs);
  return chart.bars.map((_, i) => {
    const first = startMin + i * chart.barMinutes;
    const last = first + chart.barMinutes - 1;
    return {
      waiting: waits.some(([a, b]) => a <= last && b >= first),
      agents: detail.reduce((most, d) => d.minute >= first && d.minute <= last ? Math.max(most, d.agents) : most, 0)
    };
  });
}
function terminalBars(chart, cells) {
  const keep = Math.min(CHART.taskBars, Math.max(0, Math.floor(cells)));
  if (chart === void 0 || keep === 0) return [];
  const top = TERMINAL_CHART.blocks.length - 1;
  return chart.bars.slice(-keep).map(
    (level) => level > 0 ? { glyph: TERMINAL_CHART.blocks.charAt(Math.min(top, Math.max(1, Math.round(level * top)))), tone: TERMINAL_CHART.work } : { glyph: TERMINAL_CHART.blocks.charAt(0), tone: TERMINAL_CHART.idle }
  );
}

// ../../packages/model/src/docs-links.ts
var REPO = "https://github.com/bnayae/awesome-claude/blob/main";
var EXTENSION = `${REPO}/extensions/herd/README.md`;
var PLUGIN = `${REPO}/claude-plugins/herd/README.md`;
var HERD_DOCS = {
  agents: `${EXTENSION}#agents`,
  context: `${EXTENSION}#context`,
  page: `${PLUGIN}#watch-one-job-in-detail-the-monitor-skill`,
  pane: `${PLUGIN}#the-herd-pane-inside-claude`,
  rules: `${PLUGIN}#automation-rules-answer-a-question-by-itself`
};
var DOCS_WORDS = { label: "Docs", name: "Docs: Herd documentation" };

// ../../packages/model/src/auto-line.ts
var AUTO_WAIT_WORDS = { line: "Automation may answer", hold: "I'll answer" };
var AUTO_RING_GLYPHS = ["\u25CB", "\u25D4", "\u25D1", "\u25D5", "\u25CF"];
function parseWait(value) {
  if (!isRecord(value)) return void 0;
  const id = str(value, "id");
  const openedAt = num(value, "openedAt");
  const endsAt = num(value, "endsAt");
  return id === void 0 || openedAt === void 0 || endsAt === void 0 ? void 0 : { id, openedAt, endsAt };
}
var isAskWait = (wait, ask) => wait.openedAt === ask?.openedAt;
function questionAutoWait(agent) {
  const { question, dialogQuestion, turnQuestion, ask } = agent;
  const wait = parseWait(agent.autoWait);
  if (wait === void 0 || question === void 0) return void 0;
  if (isAskWait(wait, ask)) return dialogQuestion !== true && question === ask?.spec.question ? wait : void 0;
  return dialogQuestion === true || question === turnQuestion?.text ? wait : void 0;
}
function autoLineLeft({ startsAt, endsAt }, nowMs) {
  return endsAt <= nowMs ? 0 : Math.min(1, (endsAt - nowMs) / (endsAt - startsAt));
}
function autoLineStep(line, nowMs) {
  return Math.ceil(autoLineLeft(line, nowMs) * 4);
}
function nextAutoLine(before, question, wait, nowMs) {
  if (question === void 0) return void 0;
  const same = before?.question === question ? before : void 0;
  if (wait === void 0) return same === void 0 || same.over ? same : { ...same, over: true };
  const { id: waitId, openedAt, endsAt } = wait;
  if (same?.waitId !== waitId) return { question, waitId, startsAt: openedAt, endsAt, over: false };
  const line = same.over ? { ...same, over: false } : same;
  if (line.endsAt === endsAt) return line;
  const left = autoLineLeft(line, nowMs);
  const startsAt = left > 0 && endsAt > nowMs ? endsAt - (endsAt - nowMs) / left : openedAt;
  return { ...line, startsAt, endsAt };
}
var BOX = 14;
var RADIUS = 6;
var STROKE = 2;
function waitRingSvg(step, alt) {
  const circle = `cx="7" cy="7" r="${String(RADIUS)}" fill="none" stroke="${INK.dim}" stroke-width="${String(STROKE)}"`;
  const arc = step > 0 ? `<circle ${circle} pathLength="100" stroke-dasharray="${String(step * 25)} 100" transform="rotate(-90 7 7)"/>` : "";
  const size = String(BOX);
  return {
    source: `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle ${circle} stroke-opacity="0.3"/>${arc}</svg>`,
    alt,
    width: BOX,
    height: BOX
  };
}

// ../../packages/model/src/pane-drawings.ts
var RING_STATES = ["running", "near", "quiet"];
var GLYPH_SIZE = 11;
var MARK_SIZE = 8;
function stateIconSvg(state, tasks, palette, glyphInside) {
  const tone = palette[AGENT_STATE_TONE[state]];
  const center = String(RING.box / 2);
  const ring = tasks !== void 0 && tasks.total > 0 && RING_STATES.includes(state) ? tasks : void 0;
  const parts = [];
  if (ring !== void 0) {
    const circle = `cx="${center}" cy="${center}" r="${String(RING.radius)}" fill="none" stroke-width="${String(RING.stroke)}"`;
    const dash = `${(ring.done / ring.total * RING.length).toFixed(1)} ${String(RING.length)}`;
    parts.push(
      `<g transform="rotate(-90 ${center} ${center})">`,
      `<circle ${circle} stroke="${INK.line}"/>`,
      `<circle ${circle} stroke="${tone}" stroke-linecap="round" stroke-dasharray="${dash}"/>`,
      "</g>"
    );
  }
  if (glyphInside) {
    parts.push(
      `<text x="${center}" y="${center}" fill="${tone}" font-size="${String(GLYPH_SIZE)}" text-anchor="middle" dominant-baseline="central">${AGENT_STATE_GLYPH[state]}</text>`
    );
    if (state === "needs-you") {
      parts.push(
        `<text x="${String(RING.box)}" y="${String(MARK_SIZE)}" font-size="${String(MARK_SIZE)}" text-anchor="end">${GLYPH.waitMark}</text>`
      );
    }
  }
  const size = String(RING.box);
  const alt = ring === void 0 ? agentStateTitle(state) : `${agentStateTitle(state)}, ${String(ring.done)} of ${String(ring.total)} tasks done`;
  return {
    source: `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${parts.join("")}</svg>`,
    alt,
    width: RING.box,
    height: RING.box
  };
}
var px = (n) => String(Math.round(n * 100) / 100);
function activityChartSvg(chart, variant, marks, nowMs, palette) {
  if (chart === void 0 || chart.bars.length === 0) return null;
  const skip = variant === "mini" ? Math.max(0, chart.bars.length - CHART.taskBars) : 0;
  const levels2 = chart.bars.slice(skip);
  const shownMarks = marks?.slice(skip);
  const height = variant === "mini" ? CHART.miniPx : CHART.fullPx;
  const width = levels2.length * CHART.barPx + (levels2.length - 1) * CHART.gapPx;
  const top = shownMarks === void 0 ? 0 : CHART.dotBandPx;
  const floor = height - CHART.barPx;
  const room = floor - top;
  const parts = [];
  levels2.forEach((level, i) => {
    const x = i * (CHART.barPx + CHART.gapPx);
    const barHeight = level > 0 ? Math.max(CHART.minBarPx, room * Math.round(Math.min(1, level) * 100) / 100) : CHART.idlePx;
    const fill = level > 0 ? palette.run : INK.line;
    parts.push(`<rect x="${px(x)}" y="${px(floor - barHeight)}" width="${String(CHART.barPx)}" height="${px(barHeight)}" fill="${fill}"/>`);
    const mark = shownMarks?.[i];
    if (mark === void 0) return;
    if (mark.waiting) {
      parts.push(
        `<rect x="${px(x)}" y="${px(floor + CHART.waitGapPx)}" width="${String(CHART.barPx)}" height="${String(CHART.waitMarkPx)}" fill="${palette.review}"/>`
      );
    }
    if (mark.agents >= 1) {
      parts.push(`<circle cx="${px(x + CHART.barPx / 2)}" cy="${px(CHART.barPx / 2)}" r="${px(CHART.barPx / 2)}" fill="${INK.dim}"/>`);
    }
  });
  return {
    source: `<svg xmlns="http://www.w3.org/2000/svg" width="${String(width)}" height="${String(height)}" viewBox="0 0 ${String(width)} ${String(height)}">${parts.join("")}</svg>`,
    alt: chartLabel(formatClock(chart.fromMs, nowMs), chartEndText(chart.toMs, nowMs), chart.barMinutes),
    width,
    height
  };
}

// ../../packages/model/src/card-rules.ts
var OPEN_ROWS = 20;
var DASH = "\u2014";
function stateWord(s) {
  return TASK_STATE_LABEL[s].toLowerCase();
}
function costText(cost) {
  return cost >= 10 ? String(Math.round(cost)) : cost.toFixed(2);
}
function kpiCells(kpis, nowMs) {
  const tokens = kpis.tokens === void 0 ? DASH : `${formatTokens(kpis.tokens)}${kpis.cost === void 0 ? "" : ` \xB7 \u2248 $${costText(kpis.cost)}`}`;
  return [
    ["Waited on you", formatSpan(kpis.waitedMs)],
    ["Tokens \xB7 cost", tokens],
    ["Commits", kpis.commits === void 0 ? DASH : String(kpis.commits)],
    ["Last done", kpis.lastDoneAt === void 0 ? DASH : formatAgo(nowMs - kpis.lastDoneAt)]
  ];
}
function stateBarParts(counts, total) {
  if (total === 0) return [];
  const parts = TASK_STATE_ORDER.filter((s) => counts[s] > 0).map((state) => ({ state, count: counts[state], percent: Math.max(1, Math.floor(counts[state] / total * 100)) }));
  if (parts.length === 0) return [];
  const diff = 100 - parts.reduce((sum, p) => sum + p.percent, 0);
  const largest = parts.reduce((best, p) => p.count > best.count ? p : best);
  return parts.map((p) => p === largest ? { ...p, percent: p.percent + diff } : p);
}
function taskListModel(s, nowMs, sessionWaiting) {
  const { picture } = s;
  const agentsOf = new Map(picture.milestones.flatMap((m) => m.tasks.map((row) => [row.task.id, row.running])));
  const rowOf = (t) => ({
    task: t,
    title: t.subject ?? `Task ${t.id}`,
    time: t.state === "pending" ? stateWord("pending") : `${stateWord(t.state)} \xB7 ${formatSpan(nowMs - t.since)}`,
    waiting: taskWaits(t.state, sessionWaiting),
    agents: agentsOf.get(t.id) ?? []
  });
  const shown = (t) => !isFinished(t.state) || (agentsOf.get(t.id)?.length ?? 0) > 0;
  const open = [...s.tasks.filter((t) => !isFinished(t.state)), ...s.tasks.filter((t) => isFinished(t.state) && shown(t))];
  const done = s.tasks.filter((t) => !shown(t));
  const current = s.groups.some((g) => g.name !== void 0) ? picture.milestones.find((m) => m.name === picture.current) : void 0;
  return {
    milestone: current === void 0 ? void 0 : { name: current.name, done: current.done, total: current.total },
    open: open.slice(0, OPEN_ROWS).map(rowOf),
    more: Math.max(0, open.length - OPEN_ROWS),
    lone: picture.unlinked.running.length,
    done: done.map(rowOf)
  };
}
function agentSpan(a, nowMs) {
  return formatSpan((a.endedAt ?? nowMs) - a.startedAt);
}
function moreTasksLine(more) {
  return `+ ${String(more)} more`;
}
function doneFoldLine(done, open) {
  return open ? "Hide done tasks" : `${TASK_STATE_GLYPH.done} ${plural(done, "done task")}`;
}
function noTaskLine(lone) {
  return `${String(lone)} ${NO_TASK_LINE_WORD}`;
}
function milestoneCount(done, total) {
  return `${String(done)}/${String(total)} ${DONE_WORD}`;
}
var SPARK_SECONDS = 30;
function cardChips(a, grouping, summary) {
  const chips = [];
  const flat = grouping === "flat";
  if (a.place.name !== "" || flat) {
    const worktree = a.place.kind === "worktree";
    const text2 = `${worktree ? CHIP_GLYPH.worktree : CHIP_GLYPH.branch} ${a.place.name}`;
    const title = `${worktree ? "Worktree" : "Branch"} ${a.place.name}`;
    chips.push(flat ? { kind: "place", repo: a.repo.name, text: text2, title } : { kind: "place", text: text2, title });
  }
  const t = a.tasks;
  if (t !== void 0 && t.total > 0 && !(summary !== null && summary.total > 0)) {
    chips.push({ kind: "tasks", done: t.done, total: t.total, percent: Math.round(t.done / t.total * 100), text: `${String(t.done)}/${String(t.total)}`, title: `Tasks: ${String(t.done)} of ${String(t.total)} done` });
  }
  if (a.errors !== 0) chips.push({ kind: "errors", text: `${CHIP_GLYPH.errors} ${String(a.errors)}`, title: "Errors" });
  if (a.tokens !== void 0) chips.push({ kind: "tokens", text: `${CHIP_GLYPH.tokens} ${a.tokens.toLocaleString()}`, title: `Tokens${a.model === void 0 ? "" : ` \xB7 ${a.model}`}` });
  const activity = a.activity.slice(-SPARK_SECONDS);
  if (summary === null && activity.some((v) => v > 0)) chips.push({ kind: "spark", activity });
  return chips;
}
function cardIsEmpty(chips, subagents, summary) {
  return chips.length === 0 && subagents === 0 && summary === null;
}
export {
  AGENT_KIND_BADGE,
  AGENT_STATE_GLYPH,
  AGENT_STATE_LABEL,
  AGENT_STATE_TONE,
  ANSWER_WORDS,
  AUTO_RING_GLYPHS,
  AUTO_SCOPES,
  AUTO_SENSITIVITIES,
  AUTO_WAIT_DEFAULT_S,
  AUTO_WAIT_MAX_S,
  AUTO_WAIT_MIN_S,
  AUTO_WAIT_WORDS,
  BAND_WORDS,
  CHART_TEXT,
  CHIP_GLYPH,
  DOCS_WORDS,
  DONE_WORD,
  GLYPH,
  GUESSED_WORD,
  HERD_DOCS,
  INK,
  NO_TASK_LINE_WORD,
  ON_TONE,
  OPEN_ROWS,
  ORDERS,
  PALETTE,
  PICTURE_AGENT_STATE,
  ROW_WORDS,
  RULE_TEXT_MAX,
  SENSITIVITY_WORDS,
  TASK_STATES,
  TASK_STATE_GLYPH,
  TASK_STATE_LABEL,
  TASK_STATE_TONE,
  activityChartSvg,
  agentSpan,
  answerBoard,
  autoLineStep,
  bandTasks,
  barSizeText,
  cardChips,
  cardIsEmpty,
  chartEndText,
  doneFoldLine,
  drawableText,
  formatClock,
  headLineNow,
  isFinished,
  isMonitorUrl,
  isSensitivity,
  isUndoText,
  isWaitSeconds,
  kpiCells,
  kpiLine,
  levelLine,
  milestoneCount,
  modView,
  moreTasksLine,
  needsYouLine,
  nextAutoLine,
  noTaskLine,
  parseAgent,
  parseAnswerSession,
  parseAutoChangeAnswer,
  parseAutoRuleChange,
  parseAutoRulesView,
  parseSnapshotAgent,
  parseTaskList,
  pctDoneText,
  questionAutoWait,
  ruleSensitivity,
  ruleWaitSeconds,
  sessionActivity,
  sessionMarks,
  sessionSummary,
  stateBarCells,
  stateBarParts,
  stateIconSvg,
  taskListModel,
  taskWaits,
  terminalBars,
  waitRingSvg
};
