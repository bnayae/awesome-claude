// Generated from packages/model by claude-plugins/herd/esbuild.mjs. Do not edit.

// ../../packages/model/src/state.ts
var DEFAULT_STATE_SETTINGS = { quietAfterMs: 25e3, nearDoneRatio: 0.75 };
function deriveState(agent, now, settings = DEFAULT_STATE_SETTINGS) {
  if (agent.endedAt !== void 0) return agent.failReason === void 0 ? "shipped" : "failed";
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
      return { event, ...base, ...opt("sessionTitle", str(input, "session_title")) };
    case "PreToolUse":
    case "PermissionRequest":
      return { event, ...tool() };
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
  const { endedAt: _ended, failReason: _reason, question: _question, waitingSince: _since, currentStep: _step, ...rest } = ended;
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
  const { ask: _ask, ...plain } = agent;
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
function clearQuestion(agent) {
  const { question: _question, waitingSince: _since, ...rest } = agent;
  return rest;
}
function settleQuestion(agent) {
  if (agent.ask === void 0) return clearQuestion(agent);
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
    ...settleQuestion(agent),
    currentStep: summary,
    lastStepAt: now,
    toolCalls: agent.toolCalls + 1,
    recentSteps: [...agent.recentSteps, summary].slice(-RECENT_STEPS)
  };
}
function applyHookEvent(input, event, now, resolve) {
  const rolled = rollDay(input, now);
  if (event.event === "SessionEnd") {
    return { ...dropSession(rolled, event.sessionId), pids: withoutKey(rolled.pids, event.sessionId) };
  }
  if (event.event === "Notification" && (event.notificationType === void 0 || !QUESTION_TYPES.has(event.notificationType))) return rolled;
  if (event.event === "SubagentStop" && (event.agentId === void 0 || rolled.agents[subagentId(event.sessionId, event.agentId)] === void 0)) return rolled;
  const endedTurn = rolled.agents[event.sessionId] === void 0 && rolled.history.some((h) => h.id === event.sessionId);
  if (endedTurn && !REVIVERS.has(event.event)) return rolled;
  const { state, agent } = session(rolled, event, now, resolve);
  switch (event.event) {
    case "SessionStart":
      return put(state, { ...agent, lastStepAt: now, ...event.sessionTitle === void 0 ? {} : { name: event.sessionTitle } });
    case "UserPromptSubmit": {
      const next = { ...state, turnEnded: withoutKey(state.turnEnded, event.sessionId) };
      return put(next, { ...settleQuestion(agent), lastStepAt: now, ...event.sessionTitle === void 0 ? {} : { name: event.sessionTitle } });
    }
    case "PreToolUse": {
      const summary = summarizeTool(event.toolName, event.toolInput);
      if (event.agentId === void 0) return put(state, step(agent, summary, now));
      const id = subagentId(event.sessionId, event.agentId);
      const sub = state.agents[id] ?? newAgent(id, "subagent", event.sessionId, event.agentType ?? "agent", agent, now);
      const withSub = put(state, { ...step(sub, summary, now), ...event.agentType === void 0 ? {} : { agentType: event.agentType } });
      return put(withSub, { ...agent, lastStepAt: now });
    }
    case "PostToolUseFailure":
      return put(state, { ...agent, errors: agent.errors + 1 });
    case "PermissionRequest":
      return put(state, { ...agent, question: `Allow ${summarizeTool(event.toolName, event.toolInput)}?`, waitingSince: now });
    case "Notification":
      return put(state, { ...agent, question: event.message ?? "Claude is waiting for you", waitingSince: agent.waitingSince ?? now });
    case "PermissionDenied":
      return put(state, settleQuestion(agent));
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
      const tasks = agent.tasks ?? { done: 0, total: 0 };
      return put(state, { ...agent, tasks: { ...tasks, total: tasks.total + 1 } });
    }
    case "TaskCompleted": {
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
  const rest = clearQuestion(withoutAsk);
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
  return (agent["monitorUrl"] === void 0 || typeof agent["monitorUrl"] === "string") && (ask === void 0 || isRecord(ask) && typeof ask["id"] === "string");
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
    case "shipped":
      return "\u2713 shipped";
    case "failed":
      return `\u2715 ${agent.failReason ?? "failed"}`;
    case "near":
    case "running":
      return agent.currentStep ?? "busy";
  }
}
var RANK = { "needs-you": 0, failed: 1, quiet: 2, near: 3, running: 4, shipped: 5 };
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
function lingering(state, nowMs) {
  return state.history.filter((a) => {
    if (a.endedAt === void 0) return false;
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
    const s = deriveState(agent, nowMs, settings);
    const session2 = options.mode === "agents" && agent.kind === "subagent" ? sessionName(agent.sessionId) : void 0;
    return {
      agent,
      state: s,
      avatar: avatarFor(agent),
      ...session2 === void 0 ? {} : { session: session2 },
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
  let ribbons;
  if (options.mode === "sessions") {
    ribbons = all.filter((a) => a.kind === "session").map((s) => ribbon(s, all.filter((a) => a.kind === "subagent" && a.sessionId === s.id).map((a) => ribbon(a)).sort(sort)));
  } else {
    ribbons = all.map((a) => ribbon(a));
  }
  ribbons = ribbons.filter((r) => matches(r.agent) || r.subagents.some((sub) => matches(sub.agent))).sort(sort);
  const archived = ribbons.filter((r) => isArchived(r.agent)).sort((a, b) => (archivedEntries[b.agent.sessionId]?.at ?? 0) - (archivedEntries[a.agent.sessionId]?.at ?? 0));
  ribbons = ribbons.filter((r) => !isArchived(r.agent));
  const windowMs = options.activeWithinMs;
  const latestOf = (r) => Math.max(activityAt(r.agent), ...r.subagents.map((x) => activityAt(x.agent)));
  const inWindow = (r) => windowMs === void 0 || r.state === "needs-you" || r.subagents.some((x) => x.state === "needs-you") || nowMs - latestOf(r) <= windowMs;
  const before = ribbons.length;
  ribbons = ribbons.filter(inWindow);
  const hidden = before - ribbons.length;
  const open = running.filter((a) => !isArchived(a));
  const live = open.map((a) => deriveState(a, nowMs, settings));
  const runningCount = (states) => states.filter((s) => s !== "shipped" && s !== "failed").length;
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
  const optional = {
    agentType: str(value, "agentType"),
    cwd: str(value, "cwd"),
    endedAt: num(value, "endedAt"),
    currentStep: str(value, "currentStep"),
    question: str(value, "question"),
    waitingSince: num(value, "waitingSince"),
    tokens: num(value, "tokens"),
    model: str(value, "model"),
    failReason: str(value, "failReason")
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
  const view = buildView(state, { mode: ui.mode ?? "sessions", grouping: ui.grouping ?? "repo", order: ui.order, filter: "", pinned: /* @__PURE__ */ new Set() }, nowMs);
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

// ../../packages/model/src/page-protocol.ts
function isAgent(value) {
  return isRecord(value) && str(value, "id") !== void 0 && str(value, "sessionId") !== void 0 && (value["kind"] === "session" || value["kind"] === "subagent");
}
function isAsk(value) {
  return isRecord(value) && str(value, "id") !== void 0 && isRecord(value["spec"]);
}
function parsePermissions(value) {
  if (!Array.isArray(value)) return null;
  const out = [];
  for (const item of value) {
    if (!isRecord(item)) return null;
    const requestId = str(item, "requestId");
    const question = str(item, "question");
    const detail = str(item, "detail");
    if (requestId === void 0 || question === void 0 || detail === void 0) return null;
    out.push({ requestId, question, detail });
  }
  return out;
}
function parsePageServerMessage(json) {
  if (!isRecord(json) || json["type"] !== "page") return null;
  const { session: session2, subagents, ask } = json;
  const nowMs = num(json, "nowMs");
  const permissions = parsePermissions(json["permissions"]);
  if (nowMs === void 0 || permissions === null) return null;
  if (session2 !== null && !isAgent(session2)) return null;
  if (!Array.isArray(subagents) || !subagents.every(isAgent)) return null;
  if (ask !== null && !isAsk(ask)) return null;
  return { type: "page", session: session2, subagents, ask, permissions, nowMs };
}
function parsePageClientMessage(json) {
  if (!isRecord(json)) return null;
  const type = str(json, "type");
  if (type === "answer") {
    const requestId = str(json, "requestId");
    const behavior = str(json, "behavior");
    if (requestId === void 0 || behavior !== "allow" && behavior !== "deny") return null;
    return { type, requestId, behavior };
  }
  if (type === "ask-answer") {
    const askId = str(json, "askId");
    if (askId === void 0 || !("answer" in json)) return null;
    return { type, askId, answer: json["answer"] };
  }
  return null;
}
export {
  ANSWER_MAX,
  DEFAULT_STATE_SETTINGS,
  EMPTY_HERD,
  ORDERS,
  USAGE_KEEP_DAYS,
  WINDOWS,
  activityAt,
  addUsage,
  ageTone,
  applyAgentsPoll,
  applyAskClose,
  applyAskOpen,
  applyHookEvent,
  applyMonitorLink,
  avatarFor,
  badgeMarkdown,
  badgeStats,
  bool,
  buildView,
  dayKey,
  deriveState,
  formatAge,
  formatElapsed,
  isHerdState,
  isMonitorUrl,
  isRecord,
  modView,
  nowText,
  num,
  parseAgent,
  parseAskAnswer,
  parseAskSpec,
  parseDayStats,
  parseDays,
  parseHookEvent,
  parsePageClientMessage,
  parsePageServerMessage,
  parseUsageDays,
  pruneStale,
  str,
  streak,
  summarizeTool,
  usageKeyOf
};
