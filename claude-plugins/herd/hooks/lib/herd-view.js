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
var GLYPH = { cell: "\u25A0", waitMark: "\u270B" };
var pad2 = (n) => String(n).padStart(2, "0");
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

// ../../packages/model/src/timeline.ts
var MAX_RUNS = 2e3;
var MS_PER_MINUTE = 6e4;
var MAX_BARS = 48;
var BAR_SIZES = CHART.sizeStepsMin;
var minuteOf = (ms) => Math.floor(ms / MS_PER_MINUTE);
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
var ITEM_STATUS = new Map([
  ...TASK_STATES.map((state) => [state, state]),
  ["deleted", "deleted"],
  ["in_progress", "running"],
  ["completed", "done"]
]);
var isFinished = (state) => state === "done" || state === "skipped";
function taskCounts(list) {
  return { done: list.filter((row) => isFinished(row.state)).length, total: list.length };
}

// ../../packages/model/src/herd.ts
var QUIET_WITH_DEAD_PROCESS_MS = 10 * 6e4;
var QUIET_WITHOUT_PROCESS_MS = 60 * 6e4;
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
function hash(text) {
  let h = 0;
  for (const ch of text) h = h * 31 + (ch.codePointAt(0) ?? 0) >>> 0;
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
  const work = mergeRuns(task.work ?? []);
  const head = work[0];
  const tail = work[work.length - 1];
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
function urgentState(tasks, first, last) {
  return URGENCY.find((state) => tasks.some((segments) => segments.some(([a, b, s]) => s === state && overlap([[a, b]], first, last) > 0)));
}
function spanBars(span, work, stateOf) {
  if (span === void 0 || work.length === 0) return [];
  const [first, last] = span;
  const size = barMinutesFor((last - first + 1) * MS_PER_MINUTE, TASK_MAX_BARS);
  return buildBars(work, [], [], first, last, size, TASK_MAX_BARS).map((bar) => {
    const state = stateOf(bar.minute, Math.min(bar.minute + size - 1, last));
    return state === void 0 ? bar : { ...bar, state };
  });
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
export {
  AGENT_STATE_GLYPH,
  AGENT_STATE_TONE,
  GLYPH,
  INK,
  ON_TONE,
  ORDERS,
  PALETTE,
  TASK_STATES,
  TASK_STATE_LABEL,
  TASK_STATE_ORDER,
  TASK_STATE_TONE,
  activityText,
  isFinished,
  kpiLine,
  modView,
  parseAgent,
  sessionSummary,
  stateBarCells
};
