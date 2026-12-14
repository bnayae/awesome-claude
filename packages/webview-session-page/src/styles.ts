import { CARD_STYLES } from '@herd/webview-agent-view/card';
/**
 * Colours and avatar rules copied from the agent view (packages/webview-agent-view/src/styles.ts and
 * the model's avatar set). The page CSP allows no inline styles, so everything is a class here.
 */
export const AVATAR_COLOURS = ['#c4a7ff', '#7ee0c8', '#f4d35e', '#8ab4f8', '#f28b82', '#a8dab5', '#fdcfe8', '#fbbc04'] as const;

const avatarRules = AVATAR_COLOURS.map((c, i) => `.avc-${String(i)} { background:${c}; }`).join('\n');

const THEME = `
:host, :root { --run:#d97757; --near:#3fb9a0; --amber:#e2a03f; --green:#3fb950; --red:#f85149;
  --bg:#1e1e1e; --txt:#cccccc; --dim:#8a8a8a; --hi:#e8e8e8; --card:#252526; --line:#333; --link:#6cb6ff;
  --hover:#2a2d2e; --focus:#3794ff; --btn:#333; --btn-txt:#ddd; --pri:#0e639c; --pri-txt:#fff; --step:#7aa7c7; --mono:Menlo, Consolas, monospace;
  --review:#c586c0; --fixing:#ce9178; --pending: color-mix(in srgb, var(--dim) 60%, transparent); --act: var(--focus); --idle: var(--line); }
@media (prefers-color-scheme: light) {
  :host, :root { --bg:#ffffff; --txt:#3b3b3b; --dim:#6b6b6b; --hi:#1f1f1f; --card:#f3f3f3; --line:#d4d4d4; --link:#0b61c4;
    --hover:#e8e8e8; --focus:#0b61c4; --btn:#e4e4e4; --btn-txt:#222; --pri:#0e639c; --pri-txt:#fff; --step:#2c6c95; }
}
`;

/** Document level: the page background and font, applied as a constructable stylesheet by main.ts. */
export const DOCUMENT_STYLES = `${THEME}
* { box-sizing:border-box; }
body { margin:0; background:var(--bg); color:var(--txt); font:14px/1.5 -apple-system, "Segoe UI", sans-serif; }
`;

/** Element level: lit adopts this into the shadow root. */
export const PAGE_STYLES = `${THEME}
:host { display:block; max-width:720px; margin:0 auto; padding:16px; container-type:inline-size; }
.banner { border:1px solid var(--line); border-radius:6px; padding:8px 10px; margin-bottom:12px; color:var(--dim); }
.banner.lost { border-color:var(--red); color:var(--red); }
.card { border:1px solid var(--line); border-radius:6px; padding:10px 12px; margin-bottom:12px; background:var(--card); }
.card.ask { border-color:var(--amber); }
.head { display:flex; align-items:center; gap:8px; min-width:0; }
.name { color:var(--hi); font-weight:600; font-size:16px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.state { margin-left:auto; font-size:12px; border:1px solid var(--line); border-radius:10px; padding:0 8px; white-space:nowrap; }
.state.running { color:var(--run); } .state.near { color:var(--near); } .state.needs-you { color:var(--amber); }
.state.shipped { color:var(--green); } .state.failed { color:var(--red); } .state.quiet { color:var(--dim); }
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
.detail { font-family:var(--mono); font-size:12px; white-space:pre-wrap; word-break:break-all; margin:4px 0 8px; max-height:200px; overflow:auto; }
.acts { display:flex; gap:8px; flex-wrap:wrap; margin-top:8px; }
button { font:inherit; font-size:13px; background:var(--btn); color:var(--btn-txt); border:1px solid var(--line); border-radius:4px; padding:4px 12px; cursor:pointer; }
button.pri { background:var(--pri); color:var(--pri-txt); border-color:transparent; }
button:disabled { opacity:.5; cursor:default; }
textarea { width:100%; min-height:64px; font:inherit; background:var(--bg); color:var(--txt); border:1px solid var(--line); border-radius:4px; padding:6px; }
.empty { color:var(--dim); text-align:center; padding:24px 0; }

${CARD_STYLES}
/* The page is wide: the KPI grid is one row of five (one column per KPI cell). Below 300px the card's own 2 columns apply. */
@container (min-width: 300px) { .hcard .kpis { grid-template-columns:repeat(5, minmax(0, 1fr)); } }
.hcard .ol { margin:6px 0 0; }
`;
