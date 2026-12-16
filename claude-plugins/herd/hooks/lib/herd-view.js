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
var SUMMARY_MAX = 140;
var EXCERPT_LINES = 3;
var EXCERPT_LINE_MAX = 120;
function promptExcerpt(prompt) {
  const lines = prompt.split("\n").map((line) => line.trim()).filter((line) => line !== "");
  const kept = lines.slice(0, EXCERPT_LINES).map((line) => line.length > EXCERPT_LINE_MAX ? line.slice(0, EXCERPT_LINE_MAX) : line);
  const cut = lines.length > EXCERPT_LINES || lines.slice(0, EXCERPT_LINES).some((line) => line.length > EXCERPT_LINE_MAX);
  const text2 = kept.join("\n");
  return { text: cut ? `${text2}
...` : text2, cut };
}

// ../../packages/model/src/hook-event.ts
function toolInput(raw) {
  const value = raw["tool_input"];
  if (!isRecord(value)) return {};
  const out = {};
  for (const [key, field] of Object.entries(value)) {
    if (typeof field === "string" || typeof field === "number" || typeof field === "boolean" || field === null) out[key] = field;
  }
  return out;
}
function opt(key, value) {
  if (value === void 0) return {};
  const out = {};
  out[key] = value;
  return out;
}
function nativeStatus(value) {
  return value === "pending" || value === "in_progress" || value === "completed" ? value : void 0;
}
function taskChange(toolName, input) {
  const toolIn = isRecord(input["tool_input"]) ? input["tool_input"] : {};
  const toolOut = isRecord(input["tool_response"]) ? input["tool_response"] : {};
  switch (toolName) {
    case "TaskCreate": {
      const task = isRecord(toolOut["task"]) ? toolOut["task"] : void 0;
      const id = task === void 0 ? void 0 : str(task, "id");
      if (id === void 0) return void 0;
      const subject = str(task ?? {}, "subject") ?? str(toolIn, "subject");
      return { kind: "native", id, status: "pending", ...subject === void 0 ? {} : { subject } };
    }
    case "TaskUpdate": {
      const id = str(toolIn, "taskId");
      const given = str(toolIn, "status");
      const status = given === "deleted" ? given : nativeStatus(given);
      if (id === void 0 || status === void 0 || toolOut["success"] === false) return void 0;
      const subject = str(toolIn, "subject");
      return { kind: "native", id, status, ...subject === void 0 ? {} : { subject } };
    }
    case "TodoWrite": {
      const list = toolIn["todos"];
      if (!Array.isArray(list)) return void 0;
      const todos = list.flatMap((item) => {
        const content = isRecord(item) ? str(item, "content") : void 0;
        const status = isRecord(item) ? nativeStatus(str(item, "status")) : void 0;
        return content === void 0 || status === void 0 ? [] : [{ content, status }];
      });
      return { kind: "todos", todos };
    }
    default:
      return void 0;
  }
}
function parseHookEvent(input) {
  if (!isRecord(input)) return null;
  const sessionId = str(input, "session_id");
  const event = str(input, "hook_event_name");
  if (sessionId === void 0 || event === void 0) return null;
  const base = {
    sessionId,
    cwd: str(input, "cwd") ?? "",
    ...opt("agentId", str(input, "agent_id")),
    ...opt("agentType", str(input, "agent_type"))
  };
  const tool = () => ({ ...base, toolName: str(input, "tool_name") ?? "", toolInput: toolInput(input) });
  switch (event) {
    case "SessionStart":
      return { event, ...base, ...opt("source", str(input, "source")), ...opt("sessionTitle", str(input, "session_title")) };
    case "UserPromptSubmit":
      return { event, ...base, ...opt("sessionTitle", str(input, "session_title")), ...opt("prompt", str(input, "prompt")?.slice(0, PROMPT_MAX)) };
    case "PreToolUse":
    case "PermissionRequest":
      return { event, ...tool() };
    case "PostToolUse": {
      const change = taskChange(str(input, "tool_name") ?? "", input);
      return { event, ...tool(), ...change === void 0 ? {} : { taskChange: change } };
    }
    case "PostToolUseFailure":
      return { event, ...tool(), ...opt("error", str(input, "error")) };
    case "PermissionDenied":
      return { event, ...tool(), ...opt("reason", str(input, "reason")) };
    case "Notification":
      return { event, ...base, ...opt("message", str(input, "message")), ...opt("notificationType", str(input, "notification_type")) };
    case "SubagentStart":
    case "Stop":
      return { event, ...base };
    case "SubagentStop":
      return { event, ...base, ...opt("lastAssistantMessage", str(input, "last_assistant_message")) };
    case "TaskCreated":
    case "TaskCompleted":
      return { event, ...base, ...opt("taskId", str(input, "task_id")) };
    case "StopFailure":
      return { event, ...base, ...opt("error", str(input, "error")) };
    case "SessionEnd":
      return { event, ...base, ...opt("reason", str(input, "reason")) };
    default:
      return null;
  }
}
var MAX_SUMMARY = 60;
var DETAIL_KEYS = ["command", "file_path", "path", "pattern", "url", "query", "description", "prompt"];
var PATH_KEYS = /* @__PURE__ */ new Set(["file_path", "path"]);
function baseName(p) {
  const parts = p.split(/[\\/]/);
  return parts.at(-1) ?? p;
}
function summarizeTool(toolName, input) {
  for (const key of DETAIL_KEYS) {
    const value = input[key];
    if (typeof value !== "string" || value.trim() === "") continue;
    const detail = PATH_KEYS.has(key) ? baseName(value) : value.replace(/\s+/g, " ").trim();
    const cut = detail.length > MAX_SUMMARY ? `${detail.slice(0, MAX_SUMMARY - 1)}\u2026` : detail;
    return `${toolName}: ${cut}`;
  }
  return toolName;
}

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
function badgeMarkdown(stats) {
  const label = stats.successPercent === null ? `${String(stats.shipped)} shipped` : `${String(stats.shipped)} shipped \xB7 ${String(stats.successPercent)}%`;
  return `![agents](https://img.shields.io/badge/agents-${encodeURIComponent(label)}-d97757)`;
}

// ../../packages/model/src/activity.ts
var TOOL_KINDS = ["reading", "editing", "commands", "delegating", "web", "other"];
var KIND_OF = {
  Read: "reading",
  Grep: "reading",
  Glob: "reading",
  LS: "reading",
  Edit: "editing",
  Write: "editing",
  NotebookEdit: "editing",
  Bash: "commands",
  Agent: "delegating",
  Task: "delegating",
  WebFetch: "web",
  WebSearch: "web"
};
function toolKind(toolName) {
  return KIND_OF[toolName] ?? "other";
}
var UPKEEP_TOOLS = /* @__PURE__ */ new Set(["ArtifactData", "TaskCreate", "TaskUpdate", "TodoWrite"]);
var UPKEEP_PREFIX = "mcp__claude-artifacts__db_";
var UPKEEP_SCRIPT = /\/herd\/\S*\/(?:ask|task-state|monitor-link|report|session-note|tasks)\.mjs/;
function isUpkeep(toolName, toolInput2) {
  if (UPKEEP_TOOLS.has(toolName) || toolName.startsWith(UPKEEP_PREFIX)) return true;
  const command = toolInput2["command"];
  return toolName === "Bash" && typeof command === "string" && UPKEEP_SCRIPT.test(command);
}

// ../../packages/model/src/design-tokens.ts
var TONES = ["ok", "run", "review", "fix", "block", "wait"];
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
var AGENT_STATE_TONE = {
  running: "run",
  near: "ok",
  "needs-you": "review",
  quiet: "wait",
  idle: "wait",
  shipped: "ok",
  failed: "block"
};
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
  onBadge: "#ffffff"
};
var CHART = {
  barPx: 3,
  gapPx: 1,
  /** Task and group charts keep at most this many bars, the newest. */
  taskBars: 24,
  /** A session chart has at most this many bars. */
  sessionBars: 60,
  /** Bar sizes in minutes. The smallest that fits the span is used. */
  sizeStepsMin: [1, 2, 5, 10, 15, 30]
};
var GLYPH = { cell: "\u25A0", waitMark: "\u25BE" };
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
var cssVars = (p) => TONES.map((t) => `--${t}: ${p[t]};`).join(" ");
function pageTokenCss() {
  const dark = cssVars(PALETTE.dark);
  return [
    `:root { ${cssVars(PALETTE.light)} }`,
    `@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { ${dark} } }`,
    `:root[data-theme="dark"] { ${dark} }`,
    ""
  ].join("\n");
}
function pageTokenScript() {
  const vars = Object.fromEntries(Object.entries(TASK_STATE_TONE).map(([state, tone]) => [state, `--${tone}`]));
  return [
    `const ORDER = ${JSON.stringify(TASK_STATE_ORDER)};`,
    `const LABEL = ${JSON.stringify(TASK_STATE_LABEL)};`,
    `const VAR = ${JSON.stringify(vars)};`,
    `const CHART = ${JSON.stringify({ taskBars: CHART.taskBars, sessionBars: CHART.sessionBars })};`,
    ""
  ].join("\n");
}
var PAGE_TOKEN_MARKERS = {
  css: { start: "/* herd-tokens:css:start */\n", end: "/* herd-tokens:css:end */" },
  script: { start: "/* herd-tokens:script:start */\n", end: "/* herd-tokens:script:end */" }
};

// ../../packages/model/src/timeline.ts
var MAX_RUNS = 2e3;
var MS_PER_MINUTE = 6e4;
var MAX_BARS = 48;
var BAR_SIZES = CHART.sizeStepsMin;
var minuteOf = (ms) => Math.floor(ms / MS_PER_MINUTE);
var EMPTY = { working: [], waiting: [] };
function capRuns(runs) {
  return runs.length > MAX_RUNS ? runs.slice(runs.length - MAX_RUNS) : runs;
}
function addMinute(runs, minute) {
  const last = runs[runs.length - 1];
  if (last === void 0) return [[minute, minute]];
  if (minute <= last[1]) return runs;
  if (minute === last[1] + 1) return [...runs.slice(0, -1), [last[0], minute]];
  return capRuns([...runs, [minute, minute]]);
}
function markWorking(t, now) {
  const base = t ?? EMPTY;
  const working = addMinute(base.working, minuteOf(now));
  return working === base.working ? base : { ...base, working };
}
function markWork(t, now, work2) {
  const marked = markWorking(t, now);
  const minute = minuteOf(now);
  const detail = marked.detail ?? [];
  const found = detail.find((d) => d.minute === minute);
  const before = found ?? { minute, kinds: {}, agents: 0 };
  const { kind } = work2;
  const after = {
    minute,
    kinds: kind === void 0 ? before.kinds : { ...before.kinds, [kind]: (before.kinds[kind] ?? 0) + 1 },
    agents: Math.max(before.agents, work2.agents)
  };
  const next = found === void 0 ? [...detail, after].sort((a, b) => a.minute - b.minute) : detail.map((d) => d === found ? after : d);
  return { ...marked, detail: next.length > MAX_RUNS ? next.slice(next.length - MAX_RUNS) : next };
}
function addWaiting(t, from, to) {
  const base = t ?? EMPTY;
  const first = minuteOf(from);
  const lastMinute = minuteOf(to);
  if (lastMinute < first) return base;
  const last = base.waiting[base.waiting.length - 1];
  if (last !== void 0 && first <= last[1] + 1) {
    return { ...base, waiting: [...base.waiting.slice(0, -1), [Math.min(last[0], first), Math.max(last[1], lastMinute)]] };
  }
  return { ...base, waiting: capRuns([...base.waiting, [first, lastMinute]]) };
}
function barMinutesFor(durationMs, maxBars = MAX_BARS) {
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
var MAX_ITEMS = 100;
var MAX_ID = 64;
var MAX_TEXT = 200;
var ITEM_STATUS = new Map([
  ...TASK_STATES.map((state) => [state, state]),
  ["deleted", "deleted"],
  ["in_progress", "running"],
  ["completed", "done"]
]);
function parseTaskItem(value) {
  if (!isRecord(value)) return null;
  const id = str(value, "id");
  if (id === void 0 || id.length < 1 || id.length > MAX_ID) return null;
  const text2 = (record, key) => {
    if (record[key] === void 0) return void 0;
    const found = str(record, key);
    return found === void 0 ? null : found.slice(0, MAX_TEXT);
  };
  const title = text2(value, "title");
  const group = text2(value, "group");
  const note = text2(value, "note");
  if (title === null || group === null || note === null) return null;
  const word = value["status"];
  const status = typeof word === "string" ? ITEM_STATUS.get(word) : void 0;
  if (word !== void 0 && status === void 0) return null;
  return {
    id,
    ...title === void 0 ? {} : { title },
    ...group === void 0 ? {} : { group },
    ...status === void 0 ? {} : { status },
    ...note === void 0 ? {} : { note }
  };
}
function parseTaskItems(json) {
  if (!Array.isArray(json) || json.length < 1 || json.length > MAX_ITEMS) return null;
  const items = [];
  for (const value of json) {
    const item = parseTaskItem(value);
    if (item === null) return null;
    items.push(item);
  }
  return items;
}
var NATIVE_STATE = { pending: "pending", in_progress: "running", completed: "done" };
var isFinished = (state) => state === "done" || state === "skipped";
var ENDED = ["done", "skipped", "failed"];
var ACTIVE = ["running", "review", "fixing", "blocked"];
var TODO_ID = /^todo-\d+$/;
function moveTo(row, state, now, note) {
  const { doneAt: _doneAt, endedAt: _endedAt, blockedReason: _blockedReason, ...rest } = row;
  const changed = row.state !== state;
  const reopened = isFinished(row.state) && (state === "review" || state === "fixing") || row.state === "review" && state === "fixing";
  const doneAt = state === "done" ? changed ? now : row.doneAt ?? now : void 0;
  const endedAt = ENDED.includes(state) ? changed ? now : row.endedAt ?? now : void 0;
  const startedAt = row.startedAt ?? (ACTIVE.includes(state) ? now : void 0);
  const blockedReason = state === "blocked" ? note ?? row.blockedReason : void 0;
  const entry = [minuteOf(now), state];
  const states = changed ? [...row.states ?? [], entry].slice(-MAX_RUNS) : row.states;
  return {
    ...rest,
    state,
    since: changed ? now : row.since,
    reviewRounds: row.reviewRounds + (reopened ? 1 : 0),
    ...note === void 0 ? {} : { note },
    ...doneAt === void 0 ? {} : { doneAt },
    ...startedAt === void 0 ? {} : { startedAt },
    ...endedAt === void 0 ? {} : { endedAt },
    ...blockedReason === void 0 ? {} : { blockedReason },
    ...states === void 0 ? {} : { states }
  };
}
function newRow(id, subject, state, now, note) {
  return moveTo({ id, ...subject === void 0 ? {} : { subject }, state: "pending", since: now, reviewRounds: 0 }, state, now, note);
}
function upsert(list, id, update) {
  const found = list.some((row) => row.id === id);
  return found ? list.map((row) => row.id === id ? update(row) : row) : [...list, update(void 0)];
}
function itemSubject(item, row) {
  const before = row?.subject === void 0 ? void 0 : splitSubject(row.subject);
  const title = item.title ?? before?.title;
  const group = item.group ?? before?.group;
  if (title === void 0) return void 0;
  return group === void 0 ? title : `${group}${GROUP_SEPARATOR}${title}`;
}
function applyItem(list, item, now) {
  if (item.status === "deleted") return list.filter((row) => row.id !== item.id);
  const { status, note } = item;
  return upsert(list, item.id, (row) => {
    const subject = itemSubject(item, row);
    if (row === void 0) return newRow(item.id, subject, status ?? "pending", now, note);
    return moveTo(subject === void 0 ? row : { ...row, subject }, status ?? row.state, now, note);
  });
}
function applyTaskChange(list, change, now) {
  switch (change.kind) {
    case "native": {
      if (change.status === "deleted") return list.filter((row) => row.id !== change.id);
      const state = NATIVE_STATE[change.status];
      const { subject } = change;
      return upsert(
        list,
        change.id,
        (row) => row === void 0 ? newRow(change.id, subject, state, now) : moveTo(subject === void 0 ? row : { ...row, subject }, state, now)
      );
    }
    case "report": {
      const { state, note } = change;
      return upsert(
        list,
        change.id,
        (row) => row === void 0 ? newRow(change.id, note ?? `Task ${change.id}`, state, now, note) : moveTo(row, state, now, note)
      );
    }
    case "items":
      return change.items.reduce((rows, item) => applyItem(rows, item, now), [...list]);
    case "todos": {
      const kept = list.filter((row) => !TODO_ID.test(row.id));
      const todos = change.todos.map((todo, i) => {
        const id = `todo-${String(i)}`;
        const state = NATIVE_STATE[todo.status];
        const before = list.find((row) => row.id === id);
        return before === void 0 ? newRow(id, todo.content, state, now) : moveTo({ ...before, subject: todo.content }, state, now);
      });
      return [...kept, ...todos];
    }
  }
}
function taskCounts(list) {
  return { done: list.filter((row) => isFinished(row.state)).length, total: list.length };
}
function markTaskWork(list, minute) {
  return list.map((row) => row.state === "running" || row.state === "fixing" ? { ...row, work: addMinute(row.work ?? [], minute) } : row);
}

// ../../packages/model/src/herd.ts
var EMPTY_HERD = { agents: {}, history: [], today: { day: "", shipped: 0, failed: 0, agentMs: 0 }, sources: {}, pids: {}, turnEnded: {}, kinds: {} };
var HISTORY_LIMIT = 50;
var RECENT_STEPS = 6;
var QUIET_WITH_DEAD_PROCESS_MS = 10 * 6e4;
var QUIET_WITHOUT_PROCESS_MS = 60 * 6e4;
var QUESTION_TYPES = /* @__PURE__ */ new Set(["permission_prompt", "elicitation_dialog", "agent_needs_input"]);
var REVIVERS = /* @__PURE__ */ new Set(["SessionStart", "UserPromptSubmit", "PreToolUse"]);
function baseName2(p) {
  return p.split(/[\\/]/).filter((part) => part !== "").at(-1) ?? p;
}
function newAgent(id, kind, sessionId, name, place, now, cwd) {
  return { id, kind, sessionId, name, repo: place.repo, place: place.place, ...cwd === void 0 || cwd === "" ? {} : { cwd }, startedAt: now, lastStepAt: now, toolCalls: 0, errors: 0, recentSteps: [], activity: [] };
}
function withoutKey(record, key) {
  return Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));
}
function rollDay(state, now) {
  const day = dayKey(now);
  return state.today.day === day ? state : { ...state, today: { day, shipped: 0, failed: 0, agentMs: 0 } };
}
function put(state, agent) {
  return { ...state, agents: { ...state.agents, [agent.id]: agent } };
}
function session(state, event, now, resolve) {
  const running = state.agents[event.sessionId];
  if (running !== void 0) {
    return { state: state.sources[event.sessionId] === "hook" ? state : { ...state, sources: { ...state.sources, [event.sessionId]: "hook" } }, agent: running };
  }
  const ended = state.history.find((h) => h.id === event.sessionId);
  const title = "sessionTitle" in event ? event.sessionTitle : void 0;
  const agent = ended !== void 0 ? reopen(ended, now) : newAgent(event.sessionId, "session", event.sessionId, title ?? baseName2(event.cwd), resolve(event.cwd), now, event.cwd);
  const next = {
    ...state,
    history: state.history.filter((h) => h.id !== event.sessionId),
    sources: { ...state.sources, [event.sessionId]: "hook" }
  };
  return { state: put(next, agent), agent };
}
function reopen(ended, now) {
  const { endedAt: _ended, failReason: _reason, question: _question, waitingSince: _since, currentStep: _step, closedAt: _closed, ...rest } = ended;
  return { ...rest, lastStepAt: now, turnStartedAt: now };
}
function dropSession(state, sessionId) {
  const ids = new Set(Object.values(state.agents).filter((a) => a.sessionId === sessionId).map((a) => a.id));
  return {
    ...state,
    agents: Object.fromEntries(Object.entries(state.agents).filter(([id]) => !ids.has(id))),
    sources: Object.fromEntries(Object.entries(state.sources).filter(([id]) => !ids.has(id))),
    turnEnded: withoutKey(state.turnEnded, sessionId)
  };
}
function end(state, agent, now, failReason) {
  const { ask: _ask, ...plain } = closeWait(agent, now);
  const done = failReason === void 0 ? { ...plain, endedAt: now } : { ...plain, endedAt: now, failReason };
  const base = agent.kind === "session" ? dropSession(state, agent.id) : state;
  return {
    ...base,
    agents: withoutKey(base.agents, agent.id),
    sources: withoutKey(base.sources, agent.id),
    history: [done, ...state.history.filter((h) => h.id !== agent.id)].slice(0, HISTORY_LIMIT),
    today: countEnd(state.today, now - (agent.turnStartedAt ?? agent.startedAt), failReason === void 0)
  };
}
function countEnd(today, runMs, shipped) {
  const agentMs = today.agentMs + Math.max(0, runMs);
  if (!shipped) return { ...today, failed: today.failed + 1, agentMs };
  const fastestMs = today.fastestMs === void 0 ? runMs : Math.min(today.fastestMs, runMs);
  return { ...today, shipped: today.shipped + 1, agentMs, fastestMs: Math.max(0, fastestMs) };
}
function closeWait(agent, now) {
  return agent.waitingSince === void 0 ? agent : { ...agent, timeline: addWaiting(agent.timeline, agent.waitingSince, now) };
}
function clearQuestion(agent, now) {
  const { question: _question, waitingSince: _since, ...rest } = closeWait(agent, now);
  return rest;
}
function work(agent, now, kind, agents) {
  const marked = { ...agent, timeline: markWork(agent.timeline, now, { ...kind === void 0 ? {} : { kind }, agents }) };
  return agent.taskList === void 0 ? marked : { ...marked, taskList: markTaskWork(agent.taskList, minuteOf(now)) };
}
function subagentCount(state, sessionId) {
  return Object.values(state.agents).filter((a) => a.kind === "subagent" && a.sessionId === sessionId).length;
}
function withTaskChange(agent, change, now) {
  const taskList = applyTaskChange(agent.taskList ?? [], change, now);
  return { ...agent, taskList, tasks: taskCounts(taskList) };
}
function settleQuestion(agent, now) {
  if (agent.ask === void 0) return clearQuestion(agent, now);
  return { ...agent, question: agent.ask.spec.question, waitingSince: agent.ask.openedAt };
}
function subagentId(sessionId, agentId) {
  return `${sessionId}/${agentId}`;
}
function hasRunningSubagent(state, sessionId) {
  return Object.values(state.agents).some((a) => a.kind === "subagent" && a.sessionId === sessionId);
}
function step(agent, summary, now) {
  return {
    ...settleQuestion(agent, now),
    currentStep: summary,
    lastStepAt: now,
    toolCalls: agent.toolCalls + 1,
    recentSteps: [...agent.recentSteps, summary].slice(-RECENT_STEPS)
  };
}
function applyHookEvent(input, event, now, resolve) {
  const rolled = rollDay(input, now);
  if (event.event === "SessionEnd") {
    const history = rolled.history.map((h) => h.id === event.sessionId && h.closedAt === void 0 ? { ...h, closedAt: now } : h);
    return { ...dropSession({ ...rolled, history }, event.sessionId), pids: withoutKey(rolled.pids, event.sessionId) };
  }
  if (event.event === "Notification" && (event.notificationType === void 0 || !QUESTION_TYPES.has(event.notificationType))) return rolled;
  if (event.event === "SubagentStop" && (event.agentId === void 0 || rolled.agents[subagentId(event.sessionId, event.agentId)] === void 0)) return rolled;
  if (event.event === "PostToolUse" && rolled.agents[event.sessionId] === void 0) return rolled;
  const endedTurn = rolled.agents[event.sessionId] === void 0 && rolled.history.some((h) => h.id === event.sessionId);
  if (endedTurn && !REVIVERS.has(event.event)) return rolled;
  const { state, agent } = session(rolled, event, now, resolve);
  switch (event.event) {
    case "SessionStart":
      return put(state, { ...agent, lastStepAt: now, ...event.sessionTitle === void 0 ? {} : { name: event.sessionTitle } });
    case "UserPromptSubmit": {
      const next = { ...state, turnEnded: withoutKey(state.turnEnded, event.sessionId) };
      const excerpt = event.agentId === void 0 && event.prompt !== void 0 ? promptExcerpt(event.prompt).text : "";
      return put(next, work({ ...settleQuestion(agent, now), lastStepAt: now, ...excerpt === "" ? {} : { task: excerpt }, ...event.sessionTitle === void 0 ? {} : { name: event.sessionTitle } }, now, void 0, subagentCount(next, event.sessionId)));
    }
    case "PreToolUse": {
      const summary = summarizeTool(event.toolName, event.toolInput);
      const kind = isUpkeep(event.toolName, event.toolInput) ? void 0 : toolKind(event.toolName);
      const mark = (target, from) => kind === void 0 ? target : work(target, now, kind, subagentCount(from, event.sessionId));
      if (event.agentId === void 0) return put(state, mark(step(agent, summary, now), state));
      const id = subagentId(event.sessionId, event.agentId);
      const sub = state.agents[id] ?? newAgent(id, "subagent", event.sessionId, event.agentType ?? "agent", agent, now);
      const withSub = put(state, { ...step(sub, summary, now), ...event.agentType === void 0 ? {} : { agentType: event.agentType } });
      return put(withSub, mark({ ...agent, lastStepAt: now }, withSub));
    }
    case "PostToolUse": {
      return put(state, event.taskChange === void 0 || event.agentId !== void 0 ? agent : withTaskChange(agent, event.taskChange, now));
    }
    case "PostToolUseFailure": {
      const failed = { ...agent, errors: agent.errors + 1 };
      return put(state, isUpkeep(event.toolName, event.toolInput) ? failed : work(failed, now, void 0, subagentCount(state, event.sessionId)));
    }
    case "PermissionRequest":
      return put(state, { ...agent, question: `Allow ${summarizeTool(event.toolName, event.toolInput)}?`, waitingSince: now });
    case "Notification":
      return put(state, { ...agent, question: event.message ?? "Claude is waiting for you", waitingSince: agent.waitingSince ?? now });
    case "PermissionDenied":
      return put(state, settleQuestion(agent, now));
    case "SubagentStart": {
      if (event.agentId === void 0) return state;
      const id = subagentId(event.sessionId, event.agentId);
      const sub = newAgent(id, "subagent", event.sessionId, event.agentType ?? "agent", agent, now);
      return put(state, event.agentType === void 0 ? sub : { ...sub, agentType: event.agentType });
    }
    case "SubagentStop": {
      const sub = event.agentId === void 0 ? void 0 : state.agents[subagentId(event.sessionId, event.agentId)];
      if (sub === void 0) return state;
      const next = end(state, sub, now);
      const session2 = next.agents[event.sessionId];
      if (session2 !== void 0 && next.turnEnded[event.sessionId] && !hasRunningSubagent(next, event.sessionId)) return end(next, session2, now);
      return next;
    }
    case "TaskCreated": {
      if (agent.taskList !== void 0) return state;
      const tasks = agent.tasks ?? { done: 0, total: 0 };
      return put(state, { ...agent, tasks: { ...tasks, total: tasks.total + 1 } });
    }
    case "TaskCompleted": {
      if (agent.taskList !== void 0) return state;
      const tasks = agent.tasks ?? { done: 0, total: 0 };
      return put(state, { ...agent, tasks: { done: tasks.done + 1, total: Math.max(tasks.total, tasks.done + 1) } });
    }
    case "Stop":
      if (hasRunningSubagent(state, event.sessionId) || agent.ask !== void 0) return { ...state, turnEnded: { ...state.turnEnded, [event.sessionId]: true } };
      return end(state, agent, now);
    case "StopFailure":
      return end(state, agent, now, event.error ?? "failed");
  }
}
function applyMonitorLink(state, sessionId, url) {
  const agent = state.agents[sessionId];
  if (agent === void 0 || agent.kind !== "session") return null;
  return put(state, { ...agent, monitorUrl: url });
}
function applyTaskReport(state, sessionId, taskId, taskState2, note, now) {
  const agent = state.agents[sessionId];
  if (agent === void 0 || agent.kind !== "session") return null;
  const change = { kind: "report", id: taskId, state: taskState2, ...note === void 0 ? {} : { note } };
  return put(state, withTaskChange(agent, change, now));
}
function applyTaskItems(state, sessionId, items, now) {
  const agent = state.agents[sessionId];
  if (agent === void 0 || agent.kind !== "session") return "unknown-session";
  const list = agent.taskList ?? [];
  const needsTitle = items.some((item) => item.status !== "deleted" && item.title === void 0 && list.find((row) => row.id === item.id)?.subject === void 0);
  if (needsTitle) return "resend";
  return put(state, withTaskChange(agent, { kind: "items", items }, now));
}
function applyTaskSummary(state, sessionId, text2) {
  const task = text2.split("\n").map((line) => line.trim()).filter((line) => line !== "").slice(0, 2).join("\n").slice(0, SUMMARY_MAX);
  if (task === "") return state;
  const running = state.agents[sessionId];
  if (running !== void 0) return running.kind === "session" ? put(state, { ...running, task }) : state;
  const entry = state.history.find((h) => h.id === sessionId);
  if (entry === void 0 || entry.kind !== "session") return state;
  return { ...state, history: state.history.map((h) => h === entry ? { ...h, task } : h) };
}
function applyCommits(state, sessionId, commits) {
  const agent = state.agents[sessionId];
  if (agent === void 0 || agent.kind !== "session") return state;
  return put(state, { ...agent, commits });
}
function applyAskOpen(state, sessionId, ask, now) {
  const running = state.agents[sessionId];
  const ended = running === void 0 ? state.history.find((h) => h.id === sessionId) : void 0;
  const base = running ?? (ended === void 0 ? void 0 : reopen(ended, now));
  if (base === void 0 || base.kind !== "session") return null;
  const next = ended === void 0 ? state : { ...state, history: state.history.filter((h) => h.id !== sessionId), sources: { ...state.sources, [sessionId]: "hook" } };
  return put(next, { ...base, ask, question: ask.spec.question, waitingSince: now });
}
function applyAskClose(state, sessionId, askId, now) {
  const agent = state.agents[sessionId];
  if (agent?.ask?.id !== askId) return state;
  const { ask: _ask, ...withoutAsk } = agent;
  const rest = clearQuestion(withoutAsk, now);
  const next = put(state, rest);
  return next.turnEnded[sessionId] && !hasRunningSubagent(next, sessionId) ? end(next, rest, now) : next;
}
function applyAgentsPoll(input, polled, now, resolve) {
  let state = rollDay(input, now);
  const seen = new Set(polled.map((p) => p.sessionId));
  for (const [id, source] of Object.entries(state.sources)) {
    if (source === "poll" && !seen.has(id)) {
      state = { ...state, agents: withoutKey(state.agents, id), sources: withoutKey(state.sources, id), pids: withoutKey(state.pids, id), kinds: withoutKey(state.kinds, id) };
    }
  }
  for (const p of polled) {
    state = { ...state, pids: { ...state.pids, [p.sessionId]: p.pid }, kinds: { ...state.kinds, [p.sessionId]: p.kind } };
    if (state.sources[p.sessionId] === "hook") continue;
    if (state.agents[p.sessionId] === void 0 && state.history.some((h) => h.id === p.sessionId)) continue;
    const known = state.agents[p.sessionId];
    const base = known ?? { ...newAgent(p.sessionId, "session", p.sessionId, p.name, resolve(p.cwd), p.startedAt, p.cwd), startedAt: p.startedAt };
    const agent = { ...base, name: p.name, lastStepAt: p.status === "busy" ? now : base.lastStepAt };
    state = { ...put(state, agent), sources: { ...state.sources, [p.sessionId]: "poll" } };
  }
  return state;
}
function pruneStale(state, now, alive) {
  let next = state;
  for (const agent of Object.values(state.agents)) {
    if (agent.kind !== "session") continue;
    const quiet = now - agent.lastStepAt;
    const pid = state.pids[agent.id];
    const stale = pid === void 0 ? agent.ask === void 0 && quiet >= QUIET_WITHOUT_PROCESS_MS : quiet >= QUIET_WITH_DEAD_PROCESS_MS && !alive(pid);
    if (!stale) continue;
    next = { ...dropSession(next, agent.id), pids: withoutKey(next.pids, agent.id) };
  }
  const orphans = Object.values(next.agents).filter((a) => a.kind === "subagent" && next.agents[a.sessionId] === void 0);
  for (const orphan of orphans) next = { ...next, agents: withoutKey(next.agents, orphan.id), sources: withoutKey(next.sources, orphan.id) };
  return next;
}
function hasValidOptionalFields(agent) {
  if (!isRecord(agent)) return false;
  const ask = agent["ask"];
  return (agent["task"] === void 0 || typeof agent["task"] === "string") && (agent["monitorUrl"] === void 0 || typeof agent["monitorUrl"] === "string") && (ask === void 0 || isRecord(ask) && typeof ask["id"] === "string");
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
function formatAge(ms) {
  const total = Math.max(0, Math.floor(ms / 1e3));
  const parts = [
    [Math.floor(total / 86400), "d"],
    [Math.floor(total % 86400 / 3600), "h"],
    [Math.floor(total % 3600 / 60), "m"],
    [total % 60, "s"]
  ];
  const first = parts.findIndex(([n]) => n > 0);
  if (first === -1) return "0s";
  return parts.slice(first, first + 3).filter(([n]) => n > 0).map(([n, u]) => `${String(n)}${u}`).join(" ");
}
var TONE_FROM_MS = 6e4;
var TONE_TO_MS = 4 * 36e5;
function ageTone(ms) {
  if (ms < TONE_FROM_MS) return 0;
  const t = Math.log(ms / TONE_FROM_MS) / Math.log(TONE_TO_MS / TONE_FROM_MS);
  return t >= 1 ? 3 : t < 0.5 ? 1 : 2;
}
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
  const total = Math.max(0, Math.floor(ms / 1e3));
  const h = Math.floor(total / 3600);
  const m = Math.floor(total % 3600 / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, "0");
  if (h > 0) return `${String(h)}h ${pad(m)}m`;
  if (m > 0) return `${String(m)}m ${pad(s)}s`;
  return `${String(s)}s`;
}
function nowText(agent, state, nowMs) {
  switch (state) {
    case "needs-you":
      return `Waiting ${formatAge(nowMs - (agent.waitingSince ?? agent.lastStepAt))} \xB7 ${agent.question ?? "Claude is waiting for you"}`;
    case "quiet": {
      const quiet = formatAge(nowMs - agent.lastStepAt);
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
  const work2 = value["work"] === void 0 ? void 0 : parseRuns(value["work"]).slice(-MAX_RUNS);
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
    ...work2 === void 0 ? {} : { work: work2 },
    ...states === void 0 ? {} : { states }
  };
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
  const taskList = Array.isArray(taskListRaw) ? taskListRaw.flatMap((row) => parseTask(row) ?? []) : void 0;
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

// ../../packages/model/src/usage.ts
var USAGE_KEEP_DAYS = 35;
var MCP_PREFIX = "mcp__";
function text(input, key) {
  const value = input[key];
  return typeof value === "string" && value !== "" ? value : null;
}
function usageKeyOf(toolName, input) {
  if (toolName === "Skill") {
    const skill = text(input, "skill");
    return skill === null ? null : `skill:${skill}`;
  }
  if (toolName === "Agent" || toolName === "Task") {
    const type = text(input, "subagent_type");
    return type === null ? null : `agent:${type}`;
  }
  if (toolName.startsWith(MCP_PREFIX)) {
    const rest = toolName.slice(MCP_PREFIX.length);
    const end2 = rest.indexOf("__");
    return end2 > 0 ? `mcp:${rest.slice(0, end2)}` : null;
  }
  return null;
}
function addUsage(days, day, key) {
  const today = days[day] ?? {};
  const merged = { ...days, [day]: { ...today, [key]: (today[key] ?? 0) + 1 } };
  const keep = new Set(Object.keys(merged).sort().slice(-USAGE_KEEP_DAYS));
  return Object.fromEntries(Object.entries(merged).filter(([k]) => keep.has(k)));
}
function parseUsageDays(value) {
  const days = {};
  if (!isRecord(value)) return days;
  for (const [day, entry] of Object.entries(value)) {
    if (!isRecord(entry)) continue;
    const counts = {};
    for (const [key, count] of Object.entries(entry)) {
      if (typeof count === "number" && Number.isInteger(count) && count >= 0) counts[key] = count;
    }
    days[day] = counts;
  }
  return days;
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

// ../../packages/model/src/ask.ts
var QUESTION_MAX = 500;
var DETAIL_MAX = 2e3;
var OPTIONS_MIN = 2;
var OPTIONS_MAX = 6;
var OPTION_MAX = 80;
var LINK_MAX = 512;
var ANSWER_MAX = 4e3;
function within(value, min, max) {
  return value.length >= min && value.length <= max;
}
function optionalText(record, key, max) {
  if (record[key] === void 0) return void 0;
  const value = str(record, key);
  return value !== void 0 && value.length <= max ? value : null;
}
function parseOptions(value) {
  if (!Array.isArray(value) || value.length < OPTIONS_MIN || value.length > OPTIONS_MAX) return null;
  const labels = [];
  for (const item of value) {
    if (typeof item !== "string" || !within(item, 1, OPTION_MAX)) return null;
    labels.push(item);
  }
  return labels;
}
function parseAskSpec(json) {
  if (!isRecord(json)) return null;
  const question = str(json, "question");
  if (question === void 0 || !within(question, 1, QUESTION_MAX)) return null;
  const detail = optionalText(json, "detail", DETAIL_MAX);
  if (detail === null) return null;
  const base = detail === void 0 ? { question } : { question, detail };
  switch (str(json, "kind")) {
    case "choice": {
      const options = parseOptions(json["options"]);
      return options === null ? null : { kind: "choice", ...base, options };
    }
    case "approval": {
      const link = optionalText(json, "link", LINK_MAX);
      if (link === null) return null;
      return { kind: "approval", ...base, ...link === void 0 ? {} : { link } };
    }
    case "text":
      return { kind: "text", ...base };
    default:
      return null;
  }
}
function parseAskAnswer(json, spec) {
  if (!isRecord(json) || str(json, "kind") !== spec.kind) return null;
  switch (spec.kind) {
    case "choice": {
      const choice = str(json, "choice");
      return choice !== void 0 && spec.options.includes(choice) ? { kind: "choice", choice } : null;
    }
    case "approval": {
      const decision = str(json, "decision");
      if (decision === "approve") return { kind: "approval", decision };
      const reason = str(json, "reason");
      return decision === "reject" && reason !== void 0 && reason.length <= ANSWER_MAX ? { kind: "approval", decision, reason } : null;
    }
    case "text": {
      const text2 = str(json, "text");
      return text2 !== void 0 && within(text2, 1, ANSWER_MAX) ? { kind: "text", text: text2 } : null;
    }
  }
}

// ../../packages/model/src/chrome-profile.ts
var CHROME_NOT_FOUND = "Chrome not found";
function parseChromeProfile(value) {
  if (!isRecord(value)) return null;
  const dir = str(value, "dir");
  const name = str(value, "name");
  const email = value["email"];
  if (dir === void 0 || name === void 0 || email !== void 0 && typeof email !== "string") return null;
  return email === void 0 ? { dir, name } : { dir, name, email };
}
function chromeInfo(profiles, defaultProfile) {
  return defaultProfile !== void 0 && profiles.some((p) => p.dir === defaultProfile) ? { profiles, defaultProfile } : { profiles };
}
function parseChromeInfo(value) {
  if (!isRecord(value)) return void 0;
  const raw = value["profiles"];
  if (!Array.isArray(raw)) return void 0;
  const profiles = [];
  for (const item of raw) {
    const profile = parseChromeProfile(item);
    if (profile === null) return void 0;
    profiles.push(profile);
  }
  return chromeInfo(profiles, str(value, "defaultProfile"));
}
function parseOpenPageResult(json) {
  if (!isRecord(json) || json["type"] !== "open-page-result") return null;
  const sessionId = str(json, "sessionId");
  const ok = json["ok"];
  const message = str(json, "message");
  if (sessionId === void 0 || typeof ok !== "boolean") return null;
  return message === void 0 ? { type: "open-page-result", sessionId, ok } : { type: "open-page-result", sessionId, ok, message };
}

// ../../packages/model/src/page-protocol.ts
function isAgent(value) {
  return isRecord(value) && str(value, "id") !== void 0 && str(value, "sessionId") !== void 0 && (value["kind"] === "session" || value["kind"] === "subagent");
}
function isAsk(value) {
  return isRecord(value) && str(value, "id") !== void 0 && isRecord(value["spec"]);
}
function parsePageServerMessage(json) {
  if (!isRecord(json) || json["type"] !== "page") return null;
  const { session: session2, subagents, ask } = json;
  const nowMs = num(json, "nowMs");
  if (nowMs === void 0) return null;
  if (session2 !== null && !isAgent(session2)) return null;
  if (!Array.isArray(subagents) || !subagents.every(isAgent)) return null;
  if (ask !== null && !isAsk(ask)) return null;
  const chrome = parseChromeInfo(json["chrome"]);
  return { type: "page", session: session2, subagents, ask, nowMs, live: json["live"] === true, ...chrome === void 0 ? {} : { chrome } };
}
function parsePageClientMessage(json) {
  if (!isRecord(json)) return null;
  const type = str(json, "type");
  if (type === "ask-answer") {
    const askId = str(json, "askId");
    if (askId === void 0 || !("answer" in json)) return null;
    return { type, askId, answer: json["answer"] };
  }
  return null;
}
function parseOpenChoice(json) {
  const { profile, remember } = json;
  if (profile !== void 0 && typeof profile !== "string" || remember !== void 0 && typeof remember !== "boolean") return null;
  return { type: "open-page", ...profile === void 0 ? {} : { profile }, ...remember === void 0 ? {} : { remember } };
}
function parseProfileSetting(json) {
  const profile = json["profile"];
  return profile === null || typeof profile === "string" ? profile : void 0;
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
var MAX_BARS2 = 48;
var TASK_MAX_BARS = 24;
function barTone(b) {
  return b.working > 0 ? "working" : "idle";
}
function isWaiting(b) {
  return b.waiting > 0;
}
function barHeight(b) {
  return barTone(b) === "idle" ? 0.12 : Math.max(0.25, Math.min(1, b.working));
}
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
function overlap(runs, first, last) {
  return runs.reduce((sum, [a, b]) => sum + Math.max(0, Math.min(b, last) - Math.max(a, first) + 1), 0);
}
function buildBars(working, waiting, detail, startMin, endMin, size, maxBars = MAX_BARS2) {
  const count = Math.ceil((endMin - startMin + 1) / size);
  const firstBar = Math.max(0, count - maxBars);
  return Array.from({ length: count - firstBar }, (_, i) => {
    const first = startMin + (firstBar + i) * size;
    const last = Math.min(first + size - 1, endMin);
    const span = last - first + 1;
    const inBar = detail.filter((d) => d.minute >= first && d.minute <= last);
    const kinds = inBar.reduce((sum, d) => {
      const next = { ...sum };
      for (const kind of TOOL_KINDS) {
        const n = d.kinds[kind];
        if (n !== void 0) next[kind] = (next[kind] ?? 0) + n;
      }
      return next;
    }, {});
    return {
      minute: first,
      working: overlap(working, first, last) / span,
      waiting: overlap(waiting, first, last) / span,
      kinds,
      agents: inBar.reduce((max, d) => Math.max(max, d.agents), 0),
      detail: inBar.length > 0
    };
  });
}
function taskSpan(task, endMin) {
  if (task.startedAt !== void 0) {
    const first = minuteOf(task.startedAt);
    return [first, Math.max(first, task.endedAt === void 0 ? endMin : minuteOf(task.endedAt))];
  }
  const work2 = mergeRuns(task.work ?? []);
  const head = work2[0];
  const tail = work2[work2.length - 1];
  return head === void 0 || tail === void 0 ? void 0 : [head[0], tail[1]];
}
function stateSegments(task) {
  const history = task.states ?? [];
  const head = history[0];
  if (head === void 0) return [[-Infinity, Infinity, task.state]];
  return [
    [-Infinity, head[0] - 1, "pending"],
    ...history.map(([minute, state], i) => {
      const next = history[i + 1];
      return [minute, next === void 0 ? Infinity : next[0] - 1, state];
    })
  ];
}
var URGENCY = ["blocked", "fixing", "review", "running"];
function majorityState(segments, first, last) {
  const minutes = /* @__PURE__ */ new Map();
  for (const [a, b, state] of segments) minutes.set(state, (minutes.get(state) ?? 0) + overlap([[a, b]], first, last));
  let best;
  for (const [a, b, state] of segments) {
    const n = minutes.get(state) ?? 0;
    if (overlap([[a, b]], first, last) > 0 && (best === void 0 || n >= best.n)) best = { state, n };
  }
  return best?.state;
}
function urgentState(tasks, first, last) {
  return URGENCY.find((state) => tasks.some((segments) => segments.some(([a, b, s]) => s === state && overlap([[a, b]], first, last) > 0)));
}
function spanBars(span, work2, stateOf) {
  if (span === void 0 || work2.length === 0) return [];
  const [first, last] = span;
  const size = barMinutesFor((last - first + 1) * MS_PER_MINUTE, TASK_MAX_BARS);
  return buildBars(work2, [], [], first, last, size, TASK_MAX_BARS).map((bar) => {
    const state = stateOf(bar.minute, Math.min(bar.minute + size - 1, last));
    return state === void 0 ? bar : { ...bar, state };
  });
}
function taskBars(task, s) {
  const segments = stateSegments(task);
  return spanBars(taskSpan(task, s.endMinute), mergeRuns(task.work ?? []), (a, b) => majorityState(segments, a, b));
}
function groupBars(tasks, endMin) {
  const spans = tasks.map((t) => taskSpan(t, endMin)).filter((span2) => span2 !== void 0);
  const span = spans.length === 0 ? void 0 : [Math.min(...spans.map(([a]) => a)), Math.max(...spans.map(([, b]) => b))];
  const segments = tasks.map(stateSegments);
  return spanBars(span, mergeRuns(tasks.flatMap((t) => t.work ?? [])), (a, b) => urgentState(segments, a, b));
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
function sessionSummary(agent, subagents, nowMs, maxBars = MAX_BARS2) {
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
  const chartStart = Math.max(startMin, endMin - maxBars * 5 + 1);
  const size = barMinutesFor((endMin - chartStart + 1) * MS_PER_MINUTE, maxBars);
  const openWait = agent.waitingSince !== void 0 && agent.endedAt === void 0 ? [[minuteOf(agent.waitingSince), endMin]] : [];
  const working = timeline?.working ?? [];
  const waiting = mergeRuns([...timeline?.waiting ?? [], ...openWait]);
  const waitedMinutes = waiting.reduce((sum, [a, b]) => sum + (b - a + 1), 0);
  const cost = estimateCost(agent.model, agent.tokens);
  const bars = buildBars(working, waiting, timeline?.detail ?? [], chartStart, endMin, size, maxBars);
  const groups = groupTasks(list).map((g) => ({
    ...g.name === void 0 ? {} : { name: g.name },
    tasks: g.tasks,
    ...taskCounts(g.tasks),
    bars: groupBars(g.tasks, endMin)
  }));
  return {
    counts,
    total,
    done,
    pct: total === 0 ? 0 : Math.round(done / total * 100),
    tasks,
    groups,
    bars,
    barMinutes: size,
    endMinute: endMin,
    durationMs,
    chartMs: chartStart === startMin ? durationMs : (endMin - chartStart + 1) * MS_PER_MINUTE,
    kpis: {
      waitedMs: waitedMinutes * MS_PER_MINUTE,
      subagents: subagents.length,
      ...agent.tokens === void 0 ? {} : { tokens: agent.tokens },
      ...cost === void 0 ? {} : { cost },
      ...agent.commits === void 0 ? {} : { commits: agent.commits },
      ...doneTimes.length === 0 ? {} : { lastDoneAt: Math.max(...doneTimes) }
    }
  };
}
var LEVELS = "\u2581\u2582\u2583\u2584\u2585\u2586\u2587\u2588";
function stateBarCells(s, cells) {
  const n = Math.max(0, Math.floor(cells));
  const filled = s.total === 0 ? 0 : Math.round(s.done / s.total * n);
  return { filled, empty: n - filled };
}
function activityText(s, cells) {
  const level = (b) => barTone(b) === "idle" ? 0 : Math.min(7, Math.max(1, Math.round(barHeight(b) * 7)));
  return s.bars.slice(-Math.max(0, Math.floor(cells))).map((b) => LEVELS.charAt(level(b))).join("");
}
var plural = (n, word) => `${String(n)} ${word}${n === 1 ? "" : "s"}`;
function kpiLine(s, nowMs) {
  const { kpis } = s;
  return [
    `waited ${formatSpan(kpis.waitedMs)}`,
    plural(kpis.subagents, "subagent"),
    ...kpis.tokens === void 0 ? [] : [`${formatTokens(kpis.tokens).replace(" ", "")} tok`],
    ...kpis.commits === void 0 ? [] : [plural(kpis.commits, "commit")],
    ...kpis.lastDoneAt === void 0 ? [] : [`last done ${formatSpan(nowMs - kpis.lastDoneAt)} ago`]
  ].join(" \xB7 ");
}

// ../../packages/model/src/activity-chart.ts
var TASK_MAX_BARS2 = CHART.taskBars;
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
var endMinuteOf = (session2, nowMs) => minuteOf(session2.endedAt ?? nowMs);
function taskActivity(task, session2, nowMs) {
  const span = taskSpan(task, endMinuteOf(session2, nowMs));
  if (span === void 0) return void 0;
  return levels(session2.timeline?.detail ?? [], span, TASK_MAX_BARS2, task.endedAt);
}
function groupActivity(tasks, session2, nowMs) {
  const endMin = endMinuteOf(session2, nowMs);
  const started = tasks.flatMap((task) => {
    const span2 = taskSpan(task, endMin);
    return span2 === void 0 ? [] : [{ task, span: span2 }];
  });
  if (started.length === 0) return void 0;
  const span = [Math.min(...started.map(({ span: [a] }) => a)), Math.max(...started.map(({ span: [, b] }) => b))];
  const ends = started.flatMap(({ task }) => task.endedAt === void 0 ? [] : [task.endedAt]);
  const toMs = ends.length === started.length ? Math.max(...ends) : void 0;
  return levels(session2.timeline?.detail ?? [], span, TASK_MAX_BARS2, toMs);
}
function sessionActivity(session2, nowMs) {
  const detail = session2.timeline?.detail;
  if (detail === void 0) return void 0;
  const startMin = minuteOf(session2.startedAt);
  const endMin = Math.max(startMin, endMinuteOf(session2, nowMs));
  return levels(detail, [startMin, endMin], SESSION_MAX_BARS, session2.endedAt);
}
export {
  AGENT_STATE_GLYPH,
  AGENT_STATE_TONE,
  ANSWER_MAX,
  CHART,
  CHROME_NOT_FOUND,
  DEFAULT_STATE_SETTINGS,
  EMPTY_HERD,
  GLYPH,
  GROUP_SEPARATOR,
  INK,
  ON_TONE,
  ORDERS,
  PAGE_TOKEN_MARKERS,
  PALETTE,
  PROMPT_MAX,
  SUMMARY_MAX,
  TASK_STATES,
  TASK_STATE_LABEL,
  TASK_STATE_ORDER,
  TASK_STATE_TONE,
  TIME_FIXTURES,
  TONES,
  TOOL_KINDS,
  USAGE_KEEP_DAYS,
  WINDOWS,
  activityAt,
  activityText,
  addUsage,
  addWaiting,
  ageTone,
  applyAgentsPoll,
  applyAskClose,
  applyAskOpen,
  applyCommits,
  applyHookEvent,
  applyMonitorLink,
  applyTaskChange,
  applyTaskItems,
  applyTaskReport,
  applyTaskSummary,
  avatarFor,
  badgeMarkdown,
  badgeStats,
  barHeight,
  barMinutesFor,
  barTone,
  bool,
  buildView,
  chromeInfo,
  dayKey,
  deriveState,
  estimateCost,
  formatAge,
  formatClock,
  formatElapsed,
  formatSpan,
  formatTokens,
  groupActivity,
  isFinished,
  isHerdState,
  isMonitorUrl,
  isRecord,
  isUpkeep,
  isWaiting,
  kpiLine,
  markTaskWork,
  markWork,
  markWorking,
  modView,
  nowText,
  num,
  pageTokenCss,
  pageTokenScript,
  parseAgent,
  parseAskAnswer,
  parseAskSpec,
  parseChromeInfo,
  parseDayStats,
  parseDays,
  parseHookEvent,
  parseOpenChoice,
  parseOpenPageResult,
  parsePageClientMessage,
  parsePageServerMessage,
  parseProfileSetting,
  parseTaskItems,
  parseUsageDays,
  promptExcerpt,
  pruneStale,
  sessionActivity,
  sessionSummary,
  splitSubject,
  stateBarCells,
  str,
  streak,
  summarizeTool,
  taskActivity,
  taskBars,
  taskCounts,
  toolKind,
  usageKeyOf
};
