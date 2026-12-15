import { CARD_STYLES } from '@herd/webview-agent-view/card';
/**
 * Colours and avatar rules copied from the agent view (packages/webview-agent-view/src/styles.ts and
 * the model's avatar set). The page CSP allows no inline styles, so everything is a class here.
 */
export const AVATAR_COLOURS = ['#c4a7ff', '#7ee0c8', '#f4d35e', '#8ab4f8', '#f28b82', '#a8dab5', '#fdcfe8', '#fbbc04'] as const;

const avatarRules = AVATAR_COLOURS.map((c, i) => `.avc-${String(i)} { background:${c}; }`).join('\n');

const THEME = `
:host, :root { --run:#d97757; --near:#3fb9a0; --amber:#e2a03f; --green:#3fb950; --red:#f85149;
  --bg:#11161d; --txt:#cdd5de; --dim:#98a3b1; --hi:#e6ebf1; --card:#18202a; --line:#2a3440; --link:#6ea2ff;
  --hover:#1f2935; --focus:#3794ff; --btn:#333; --btn-txt:#ddd; --pri:#0e639c; --pri-txt:#fff; --step:#7aa7c7; --mono:Menlo, Consolas, monospace;
  --review:#c586c0; --fixing:#ce9178; --pending: color-mix(in srgb, var(--dim) 60%, transparent); --act: var(--focus); --idle: var(--line); }
@media (prefers-color-scheme: light) {
  :host, :root { --bg:#f6f7f9; --txt:#2a3440; --dim:#5d6877; --hi:#17202b; --card:#ffffff; --line:#dde2e8; --link:#0b61c4;
    --hover:#eef1f5; --focus:#0b61c4; --btn:#e4e4e4; --btn-txt:#222; --pri:#0e639c; --pri-txt:#fff; --step:#2c6c95; }
}
`;

/** Document level: the page background and font, applied as a constructable stylesheet by main.ts. */
export const DOCUMENT_STYLES = `${THEME}
* { box-sizing:border-box; }
body { margin:0; background:var(--bg); color:var(--txt); font:15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
`;

/** Element level: lit adopts this into the shadow root. */
export const PAGE_STYLES = `${THEME}
:host { display:block; max-width:1180px; margin:0 auto; padding:28px 16px 48px; container-type:inline-size; }
* { box-sizing:border-box; }
.banner { border:1px solid var(--line); border-radius:6px; padding:8px 10px; margin-bottom:12px; color:var(--dim); }
.banner.lost { border-color:var(--red); color:var(--red); }
.card { border:1px solid var(--line); border-radius:10px; padding:12px 16px; margin-bottom:20px; background:var(--card); }
.card.ask { border-color:var(--amber); }
.head { display:flex; align-items:center; gap:8px; min-width:0; }
.name { color:var(--hi); font-weight:600; font-size:16px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
header { margin-bottom:20px; }
header h1.name { margin:0; font-size:1.45rem; line-height:1.3; min-width:0; }
.live { flex:none; display:inline-flex; align-items:center; gap:6px; font-family:var(--mono); font-size:12px; color:var(--dim); white-space:nowrap; }
.live .ldot { width:8px; height:8px; border-radius:50%; background:var(--dim); }
.live.on .ldot { background:var(--green); }
.state { margin-left:auto; font-size:12px; border:1px solid var(--line); border-radius:10px; padding:0 8px; white-space:nowrap; }
.state.running { color:var(--run); } .state.near { color:var(--near); } .state.needs-you { color:var(--amber); }
.state.shipped { color:var(--green); } .state.failed { color:var(--red); } .state.quiet, .state.idle { color:var(--dim); }
.meta { color:var(--dim); font-size:12px; margin:2px 0 8px; }
.av { width:20px; height:20px; border-radius:4px; display:inline-flex; align-items:center; justify-content:center; flex:none; font-size:12px; font-weight:700; color:#111; background:#aaa; }
.av.emoji { background:none; font-size:15px; }
${avatarRules}
.pill { flex:none; font-size:11px; line-height:16px; padding:0 7px; border-radius:8px; color:var(--amber); background:#4a3510; white-space:nowrap; }
@media (prefers-color-scheme: light) { .pill { background:#fbe9c8; } }
.now { font-family:var(--mono); font-size:13px; color:var(--step); margin:4px 0; word-break:break-word; }
.link, a { color:var(--link); }
h2 { font-size:12px; text-transform:uppercase; letter-spacing:.05em; color:var(--dim); margin:16px 0 6px; }
.sub { display:flex; align-items:center; gap:8px; padding:4px 0; border-top:1px solid var(--line); min-width:0; }
.sub .sn { color:var(--hi); white-space:nowrap; }
.sub .ss { font-family:var(--mono); font-size:12px; color:var(--step); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; min-width:0; }
.q { color:var(--hi); font-weight:600; margin:0 0 4px; }
.hcard > .q { margin:0 0 2px; }
.hcard > .meta { margin:0 0 20px; }
.detail { font-family:var(--mono); font-size:12px; white-space:pre-wrap; word-break:break-all; margin:4px 0 8px; max-height:200px; overflow:auto; }
.acts { display:flex; gap:8px; flex-wrap:wrap; margin-top:8px; }
button { font:inherit; font-size:13px; background:var(--btn); color:var(--btn-txt); border:1px solid var(--line); border-radius:4px; padding:4px 12px; cursor:pointer; }
button.pri { background:var(--pri); color:var(--pri-txt); border-color:transparent; }
button:disabled { opacity:.5; cursor:default; }
/* Chrome profile: ✎ <default> after the claude.ai link, the inline picker under it, and a failed open's note. */
.ppedit { background:none; border:0; padding:0 4px; font-size:13px; color:var(--dim); }
.ppedit:hover { color:var(--hi); }
.ppedit:focus-visible, .pgrow a:focus-visible { outline:2px solid var(--focus); outline-offset:2px; }
.ppick { max-width:420px; margin:-4px 0 12px; padding:12px 14px; border:1px solid var(--line); border-radius:8px; background:var(--card); font-size:14px; }
.pptitle { color:var(--hi); font-weight:600; margin-bottom:8px; }
.ppopts { display:flex; flex-direction:column; gap:4px; margin-bottom:10px; }
.ppopt, .ppmem { display:flex; align-items:center; gap:8px; cursor:pointer; min-width:0; }
.ppopt input, .ppmem input { margin:0; flex:none; accent-color:var(--focus); }
.ppopt span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.ppmem { color:var(--dim); margin-bottom:12px; }
.ppbtns { display:flex; gap:8px; }
.pgnote { margin:-4px 0 12px; }
.pgnote .meta { margin:0; }
textarea { width:100%; min-height:64px; font:inherit; background:var(--bg); color:var(--txt); border:1px solid var(--line); border-radius:4px; padding:6px; }
.empty { color:var(--dim); text-align:center; padding:24px 0; }

${CARD_STYLES}
/* Summary card: count and toggle, state bar and session chart on one line, legend, KPIs. */
.card.summary { display:grid; gap:10px; padding:16px; }
.card.summary .achart.summary, .card.summary .kpis { margin:0; }
.srow { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px 16px; }
.count { font-size:1.1rem; color:var(--hi); font-variant-numeric:tabular-nums; }
.count big { font-size:1.6rem; font-weight:600; }
.hcard .summary .sbar { height:7px; border-radius:999px; }
/* One line at every width: the progress bar takes the free width (and shrinks to 60px), the session chart sits after it. */
.prow { display:flex; flex-wrap:nowrap; align-items:flex-end; gap:8px 18px; }
.hcard .prow .sbar { flex:1; min-width:60px; margin-bottom:3px; }
.hcard .achart.summary { flex:none; width:150px; }
.hcard .achart.summary .bars { width:150px; height:15px; }
.hcard .achart.summary .bars > .bs { flex:1; min-width:1px; }
.legend { display:flex; flex-wrap:wrap; gap:6px 14px; font-size:13px; color:var(--dim); }
.legend .sw { display:inline-block; width:9px; height:9px; border-radius:2px; margin-right:5px; vertical-align:-1px; background:currentColor; }
.toggle { font-size:13px; padding:4px 10px; border-radius:999px; border:1px solid var(--line); background:transparent; color:var(--hi); }
.toggle[aria-pressed="true"] { border-color:var(--green); color:var(--green); }
.toggle:focus-visible, .dfold button:focus-visible, tr.task:focus-visible { outline:2px solid var(--focus); outline-offset:2px; }
/* Groups: a title-case heading with its done count and chart, then the task table. */
section.group { margin-bottom:20px; }
.ghead { display:flex; align-items:center; gap:12px; margin:0 0 8px; cursor:pointer; border-radius:6px; }
.ghead:focus-visible { outline:2px solid var(--focus); outline-offset:2px; }
.ghead .caret { flex:none; width:1em; color:var(--dim); }
.hcard .ghead .sbar { flex:none; width:72px; min-width:72px; height:5px; border-radius:3px; }
.ghead h2 { margin:0; font-size:14px; font-weight:700; letter-spacing:.05em; text-transform:none; color:var(--dim); }
.ghead .gcount { margin-left:8px; font-weight:500; letter-spacing:0; text-transform:none; font-variant-numeric:tabular-nums; }
.hcard .ghead .achart.task { width:100px; }
.hcard .ghead .achart.task .bars { width:100px; height:12px; }
.hcard .wbox .achart.task { width:84px; }
.hcard .wbox .achart.task .bars { width:84px; height:13px; }
/* Quieter bars on this page only (the sidebar card keeps its own look): 1.5px gaps and corners, busy bars at 70%, status hue mixed 45% toward the card. */
.hcard .achart .bars, .hcard .achart.task .bars { gap:1.5px; }
.hcard .achart .bs > i { border-radius:1.5px 1.5px 0 0; }
.hcard .achart .bs > i.b-working { opacity:.7; background:color-mix(in srgb, var(--act) 55%, var(--card)); }
.hcard .achart .bs > i.b-st-running { background:color-mix(in srgb, var(--run) 55%, var(--card)); }
.hcard .achart .bs > i.b-st-review { background:color-mix(in srgb, var(--review) 55%, var(--card)); }
.hcard .achart .bs > i.b-st-fixing { background:color-mix(in srgb, var(--fixing) 55%, var(--card)); }
.hcard .achart .bs > i.b-st-blocked, .hcard .achart .bs > i.b-st-failed { background:color-mix(in srgb, var(--red) 55%, var(--card)); }
.hcard .achart .bs > i.b-st-done { background:color-mix(in srgb, var(--green) 55%, var(--card)); }
.hcard .achart .bs > i.b-st-pending { background:color-mix(in srgb, var(--pending) 55%, var(--card)); }
.hcard .achart .bs > i.b-st-skipped { background:color-mix(in srgb, #484f58 55%, var(--card)); }
.tablewrap { overflow-x:auto; background:var(--card); border:1px solid var(--line); border-radius:10px; }
/* Fixed columns, so the tables of all groups line up. */
table { width:100%; border-collapse:collapse; min-width:560px; table-layout:fixed; }
th:nth-child(1) { width:3.75rem; } th:nth-child(3) { width:7.25rem; } th:nth-child(4) { width:22%; } th:nth-child(5) { width:9.5rem; }
th, td { text-align:left; padding:10px 12px; border-bottom:1px solid var(--line); vertical-align:middle; }
tbody tr:last-child td { border-bottom:0; }
th { font-size:12px; font-weight:600; text-transform:uppercase; letter-spacing:.06em; color:var(--dim); }
tr.task { cursor:pointer; outline:none; }
tr.task:hover td, tr.task.sel td { background:var(--hover); }
td.id { font-family:var(--mono); font-size:13px; color:var(--dim); white-space:nowrap; }
td.what { color:var(--hi); }
.wbox { display:flex; flex-wrap:wrap; align-items:center; gap:4px 10px; min-width:0; }
.wt { flex:0 1 auto; min-width:0; overflow-wrap:anywhere; }
.nline { display:none; }
.dwhen { display:none; }
td.note { color:var(--dim); font-size:13px; overflow-wrap:anywhere; }
td.when { font-family:var(--mono); font-size:12px; color:var(--dim); white-space:nowrap; font-variant-numeric:tabular-nums; }
.spill { display:inline-block; font-size:12px; font-weight:600; padding:2px 8px; border-radius:999px; border:1px solid currentColor; white-space:nowrap; }
tr.drow td { padding:4px 12px 10px; }
tr.dfold td { padding:0; }
.dfold button { width:100%; text-align:left; padding:10px 12px; border:0; border-radius:0; font-size:14px; background:color-mix(in srgb, var(--green) 7%, transparent); color:var(--green); }
.dfold button:hover { background:color-mix(in srgb, var(--green) 13%, transparent); }
/* The page is wide: the KPI grid is one row of five (one column per KPI cell). Below 300px the card's own 2 columns apply. */
@container (min-width: 300px) { .hcard .kpis { grid-template-columns:repeat(5, minmax(0, 1fr)); } }
.hcard .ol { margin:6px 0 0; }
/* Stat values wrap instead of being cut (this page only; the sidebar card keeps its ellipsis). */
.hcard .kpis .v { white-space:normal; overflow:visible; text-overflow:clip; overflow-wrap:anywhere; }
/* Narrow: the table fits the width (Task, What, Status). The note moves under the title, Updated moves into the row drill. Stats take 3 columns and smaller type. */
@media (max-width: 599px) {
  table { min-width:0; }
  th:nth-child(4), th:nth-child(5), td.note, td.when { display:none; }
  th:nth-child(1) { width:2.75rem; } th:nth-child(3) { width:6rem; }
  .wt { flex:1 1 100%; }
  .nline { display:block; color:var(--dim); font-size:13px; font-weight:400; overflow-wrap:anywhere; margin-top:2px; }
  .dwhen { display:block; }
  .hcard .kpis { grid-template-columns:repeat(3, minmax(0, 1fr)); }
  .hcard .kpis .v { font-size:13px; }
  .hcard .kpis .k { font-size:11px; }
}
`;
