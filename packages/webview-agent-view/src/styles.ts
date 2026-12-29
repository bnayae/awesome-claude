import { INK, RING } from '@herd/model';
import { AGENT_STATE_STYLES, CARD_STYLES } from './card.js';

/**
 * Agent view styles, ported from the approved prototype (docs/design/agent-view-prototype.html).
 * Text and surfaces use VS Code theme colours; state colours come from the design tokens (`CARD_STYLES`).
 * Loaded as a constructable stylesheet, so the webview CSP needs no inline styles.
 */
export const STYLES = `
:root { --txt: var(--vscode-foreground, #cccccc); --dim: var(--vscode-descriptionForeground, ${INK.dim});
  --hi: var(--vscode-editor-foreground, #e8e8e8); --rib: var(--vscode-sideBar-background, #252526);
  --line: var(--vscode-panel-border, ${INK.line}); --hover: var(--vscode-list-hoverBackground, #2a2d2e);
  --focus: var(--vscode-focusBorder, #3794ff); --mono: var(--vscode-editor-font-family, Menlo, Consolas, monospace); }
* { box-sizing:border-box; }
body { margin:0; padding:0; background: var(--vscode-editor-background, #1e1e1e); color:var(--txt); font: var(--vscode-font-size, 13px)/1.45 var(--vscode-font-family, -apple-system, "Segoe UI", sans-serif); overflow:hidden; }
herd-agent-view { display:flex; flex-direction:column; height:100vh; }
.view { display:flex; flex-direction:column; min-height:0; flex:1; outline:none; position:relative; container-type:inline-size; }
.vh { display:flex; align-items:center; gap:6px; padding:6px 10px; border-bottom:1px solid var(--line); flex:none; flex-wrap:wrap; }
.vh .title { font-size:11px; text-transform:uppercase; letter-spacing:.05em; color:var(--dim); margin-right:4px; }
.seg { display:inline-flex; background: var(--vscode-input-background, #2a2a2a); border-radius:5px; padding:2px; }
.seg button { font:inherit; font-size:11px; padding:2px 8px; border-radius:4px; color:var(--dim); cursor:pointer; background:none; border:none; }
.seg button.on { background: var(--vscode-button-secondaryBackground, #3c3c3c); color: var(--vscode-button-secondaryForeground, #fff); }
.sp { flex:1; }
.ib, .sortb { background:none; border:none; color:var(--dim); cursor:pointer; font:inherit; font-size:12px; padding:2px 6px; border-radius:4px; }
.docs { margin-left:auto; background:none; border:none; padding:2px 4px; border-radius:4px; font:inherit; font-size:12px; color:var(--dim); text-decoration:underline; cursor:pointer; }
.docs:hover { color:var(--hi); }
.docs:focus-visible { outline:1px solid var(--focus); outline-offset:1px; }
.ib:hover, .sortb:hover { background:var(--hover); color:var(--hi); }
.chip { font-size:11px; padding:1px 8px; border-radius:10px; border:1px solid var(--line); color:var(--dim); cursor:pointer; background:none; }
.vf { padding:6px 10px 0; flex:none; display:flex; gap:6px; align-items:center; }
.vf .win { flex:none; background: var(--vscode-dropdown-background, #2a2a2a); color: var(--vscode-dropdown-foreground, #ddd); border:1px solid var(--vscode-dropdown-border, var(--line)); border-radius:4px; font:inherit; font-size:11.5px; padding:3px 4px; max-width:120px; }
.vf input { flex:1; min-width:0; width:auto; background: var(--vscode-input-background, #2a2a2a); border:1px solid var(--focus); color: var(--vscode-input-foreground, #eee); border-radius:4px; padding:4px 6px; font:inherit; font-size:12px; }
.vl { flex:1; overflow:auto; overflow-x:hidden; padding:8px 10px; min-height:0; }
.offline { color:var(--dim); font-size:12px; padding:6px 0 8px; }
.stale .rib, .stale .strip, .stale .answers { opacity:.5; }
.note { display:flex; gap:8px; align-items:center; font-size:12px; color:var(--dim); border:1px dashed var(--line); border-radius:6px; padding:6px 8px; margin-bottom:8px; }
.note .sp { flex:1; }
.rh { display:flex; align-items:center; gap:6px; font-size:11px; color:var(--dim); margin:8px 0 4px; user-select:none; cursor:pointer; }
.rh .rn { color:var(--hi); font-weight:600; }
.rh .c-run { color:var(--run); } .rh .c-need { color:var(--review); }
.strip { border:1px solid color-mix(in srgb, var(--review) 45%, transparent); background:linear-gradient(90deg, color-mix(in srgb, var(--review) 18%, transparent), transparent); border-radius:6px; padding:6px 8px; margin-bottom:8px; }
/* A narrow sidebar: the question keeps 80px and the buttons move to the next line as one group, which wraps too. Nothing is cut off. */
.strip .sr { display:flex; flex-wrap:wrap; align-items:center; gap:4px 8px; min-width:0; }
.strip .sb { display:flex; flex-wrap:wrap; justify-content:flex-end; gap:4px 8px; min-width:0; margin-left:auto; }
.strip .at { color:var(--review); font-weight:600; white-space:nowrap; }
.strip .ap { color:color-mix(in srgb, var(--review) 55%, var(--txt)); font-size:11.5px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; min-width:0; flex:1 1 80px; }
.strip .detail { font-family:var(--mono); font-size:10.5px; color:var(--txt); white-space:pre-wrap; word-break:break-all; margin:4px 0 0 26px; max-height:120px; overflow:auto; }
/* The countdown line: calm on purpose, no number and no warning colour. The dim text alone is under 4.5:1 on the strip's tint. It keeps its height when it fades out, so nothing moves. */
.auto-wait { height:24px; display:flex; align-items:center; gap:8px; margin-left:26px; font-size:.85em; color:color-mix(in srgb, var(--dim) 75%, var(--txt)); transition:opacity .5s; }
.auto-wait.gone { opacity:0; visibility:hidden; transition:opacity .5s, visibility 0s .5s; }
.auto-say { flex:1; min-width:0; display:flex; align-items:center; gap:8px; }
.auto-text { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.auto-spin { display:inline-flex; flex:none; }
.auto-ring { width:14px; height:14px; transform:rotate(-90deg); }
.auto-ring circle { fill:none; stroke:var(--line); stroke-width:2; }
/* It starts inside its run (a negative delay), so no script moves it. */
.auto-ring .arc { stroke:var(--dim); stroke-dasharray:100; animation:ring-empty var(--ring-ms) linear var(--ring-at) both; }
@keyframes ring-empty { from { stroke-dashoffset:0; } to { stroke-dashoffset:100; } }
.auto-hold { background:none; border:none; border-radius:4px; padding:2px 0; font:inherit; color: var(--vscode-textLink-foreground, #6cb6ff); cursor:pointer; white-space:nowrap; }
.auto-hold:hover { text-decoration:underline; }
.auto-hold:focus-visible { outline:1px solid var(--focus); outline-offset:1px; }
.auto-hold[aria-disabled="true"] { color:inherit; text-decoration:none; cursor:default; }
/* The usual width of a sidebar: the header stays on one line. */
@media (max-width: 320px) {
  .vh { gap:6px 3px; }
  .vh .title { margin-right:0; }
  .vh .seg button { padding:2px 6px; }
  .vh .sortb { padding:2px 3px; }
  .docs { padding:2px 0; }
}
/* An answer that Herd gave. Gray and still: it asks for nothing. */
.answers { display:grid; gap:8px; margin-bottom:8px; }
.answer { border:1px solid var(--line); border-radius:6px; padding:6px 8px; display:grid; gap:4px; min-width:0; overflow-wrap:anywhere; }
.answer-h { display:flex; align-items:center; gap:8px; min-width:0; color:var(--dim); }
.answer-dot { width:8px; height:8px; border-radius:50%; background:var(--dim); flex:none; }
.answer-title { font-weight:600; white-space:nowrap; }
.answer-name { flex:1; min-width:0; font-size:11.5px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.answer-q { color:var(--hi); }
.answer > .answer-q { font-weight:600; }
.answer-a { color:var(--txt); font-weight:600; white-space:pre-wrap; }
.answer-why, .answer-status, .undo-form label, .undo-note, .answer-level, .decision, .level-note { color:var(--dim); font-size:.92em; }
.answer-acts { display:flex; flex-wrap:wrap; align-items:center; gap:4px 12px; min-height:22px; }
.answer-status { flex:1; min-width:0; display:flex; align-items:center; gap:8px; }
.undo-form { display:grid; gap:6px; border-top:1px solid var(--line); padding-top:6px; }
.undo-form textarea { font:inherit; width:100%; resize:vertical; padding:4px 6px; border-radius:4px; border:1px solid var(--vscode-input-border, var(--line)); background:var(--vscode-input-background, #2a2a2a); color:var(--vscode-input-foreground, #eee); }
.undo-form textarea:focus-visible, .answer-q:focus-visible, .answer .ib:focus-visible { outline:1px solid var(--focus); outline-offset:1px; }
.undo-form .btn[aria-disabled="true"] { opacity:.5; cursor:default; }
/* An empty note keeps its place for a screen reader, and takes no room. */
.undo-note:empty, .level-note:empty { position:absolute; }
/* The reason of a decision is a button: it opens the rule and its level. */
.why-box { display:grid; gap:4px; min-width:0; }
.why-btn { justify-self:start; max-width:100%; background:none; border:none; border-radius:4px; padding:0; font-family:inherit; line-height:inherit; text-align:left; overflow-wrap:anywhere; cursor:pointer; }
.why-btn:hover { color:var(--hi); text-decoration:underline; }
.decision { display:grid; gap:4px; border-left:2px solid var(--line); padding-left:8px; min-width:0; }
.level { display:flex; flex-wrap:wrap; align-items:center; gap:4px 8px; }
.level select { background: var(--vscode-dropdown-background, #2a2a2a); color: var(--vscode-dropdown-foreground, #ddd); border:1px solid var(--vscode-dropdown-border, var(--line)); border-radius:4px; font:inherit; padding:2px 4px; max-width:100%; }
.level select[aria-disabled="true"] { opacity:.5; }
.why-btn:focus-visible, .level select:focus-visible { outline:1px solid var(--focus); outline-offset:1px; }
.undo-spin { width:14px; height:14px; flex:none; animation:undo-spin 2.4s linear infinite; }
.undo-spin circle { fill:none; stroke:var(--line); stroke-width:2; }
.undo-spin .arc { stroke:var(--dim); stroke-dasharray:30 70; }
@keyframes undo-spin { to { transform:rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .undo-spin { animation:none; } }
.recent { display:grid; gap:6px; margin-top:8px; border-top:1px solid var(--line); padding-top:6px; overflow-wrap:anywhere; }
.recent-h { font-size:11px; color:var(--dim); font-weight:600; }
/* For screen readers only. */
.said { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap; }
@media (prefers-reduced-motion: reduce) { .auto-ring .arc { animation-timing-function:steps(4, end); } .auto-wait, .auto-wait.gone { transition:none; } }
.rib { position:relative; border-left:3px solid var(--run); background:var(--rib); border-radius:4px; padding:4px 8px; margin-bottom:3px; transition:opacity .8s; }
.rib:hover { background:var(--hover); }
.rib.focus { outline:1px solid var(--focus); }
${AGENT_STATE_STYLES}
.rib.s-needs-you { background:linear-gradient(90deg, color-mix(in srgb, var(--review) 12%, transparent), var(--rib) 60%); }
.rib.s-shipped { opacity:.55; }
.rib.s-failed { opacity:.7; }
.l1 { display:flex; gap:6px; align-items:center; min-width:0; cursor:pointer; }
.name { color:var(--hi); font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:40%; }
.el { color:var(--dim); font-size:11px; margin-left:auto; white-space:nowrap; padding-left:6px; font-variant-numeric:tabular-nums; }
.pinm { font-size:10px; }
.inl { color:var(--now-step); font-family:var(--mono); font-size:10.5px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; min-width:0; flex:1; }
.s-needs-you .inl { color:var(--review); } .s-failed .inl { color:var(--block); } .s-shipped .inl { color:var(--ok); }
.acts { display:flex; gap:6px; margin-top:6px; flex-wrap:wrap; }
.btn { background: var(--vscode-button-secondaryBackground, #333); border:1px solid var(--line); color: var(--vscode-button-secondaryForeground, #ddd); border-radius:4px; font:inherit; font-size:11px; padding:2px 8px; cursor:pointer; white-space:nowrap; }
.btn:hover { filter:brightness(1.15); }
.btn.pri { background: var(--vscode-button-background, #0e639c); color: var(--vscode-button-foreground, #fff); border-color:transparent; }
.btn.dng { color:var(--block); }
.det { margin-top:6px; border-top:1px solid var(--line); padding-top:6px; font-size:11px; cursor:default; }
.row { display:flex; gap:6px; color:var(--dim); align-items:center; min-height:16px; min-width:0; }
.row > b { color:var(--dim); font-weight:500; min-width:62px; flex:none; }
.row .v { color:var(--hi); }
.pb { height:4px; background:var(--line); border-radius:2px; overflow:hidden; width:90px; }
.pb i { display:block; height:100%; background:var(--run); }
.s-near .pb i { background:var(--ok); }
.spark { display:flex; align-items:flex-end; gap:var(--gap); height:12px; }
.spark i { display:block; flex:0 0 var(--bar); width:var(--bar); min-height:var(--bar-min); background:var(--run); border-radius:1px 1px 0 0; }
.spark i.idle { height:var(--bar-idle); min-height:0; background:var(--idle); border-radius:0; }
.tl { font-family:var(--mono); font-size:10.5px; color:var(--dim); flex:1; min-width:0; }
.tl div { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.tl div::before { content:"• "; }
.tl .now { color:var(--now-line); }
.tl .now::before { content:"▸ "; color:var(--run); }
.subr { display:flex; gap:6px; align-items:center; font-size:11px; padding:1px 0 1px 8px; border-left:1px solid var(--line); min-width:0; }
.subr .sn { color:var(--hi); white-space:nowrap; }
.subr .ss { color:var(--now-step); font-family:var(--mono); font-size:10.5px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; flex:1; min-width:0; }
.empty { color:var(--dim); font-size:12px; padding:20px 0; text-align:center; }
.ico { position:relative; width:18px; height:18px; flex:none; display:inline-flex; align-items:center; justify-content:center; }
.ico .g { font-size:11px; line-height:1; position:relative; }
/* The hand of a session that waits for you: on the icon's top-right corner, as on a waiting task's icon (.hcard .ic > .wm in the card styles). */
.ico > .wm { position:absolute; right:-4px; top:-4px; font-style:normal; font-size:8px; line-height:1; filter:drop-shadow(0 0 1px var(--rib)) drop-shadow(0 0 1px var(--rib)); }
.ring { position:absolute; inset:0; transform:rotate(-90deg); }
.ring .rt { fill:none; stroke:var(--line); stroke-width:${String(RING.stroke)}; }
.ring .rf { fill:none; stroke:currentColor; stroke-width:${String(RING.stroke)}; stroke-linecap:round; }
.st-needs-you .g { background:var(--review); color:var(--on-tone); width:14px; height:14px; border-radius:50%; display:flex; align-items:center; justify-content:center; font-weight:800; font-size:10px; }
.st-shipped, .st-failed { font-weight:700; }
/* Motion (spec 6.6): only the spinner and the needs-you bob loop; off with reduce motion. */
.motion .st-running .g { animation:spin 2.4s linear infinite; }
.motion .st-near .g { animation:spin 1.6s linear infinite; }
.motion .st-needs-you .g { animation:bob 1.6s ease-in-out infinite; }
/* Only the ring moves while automation may answer. */
.motion .counting .st-needs-you .g { animation:none; }
.motion .roll .col { transition:transform .7s cubic-bezier(.2,.8,.2,1); }
@keyframes spin { to { transform:rotate(360deg); } }
@keyframes bob { 0%,100% { transform:translateY(0);} 50% { transform:translateY(-1.5px);} }
@media (prefers-reduced-motion: reduce) { .g { animation:none !important; } .roll .col { transition:none !important; } }
.av { font-size:12px; width:16px; text-align:center; flex:none; }
.mono { width:16px; height:16px; border-radius:4px; font-size:9.5px; font-weight:700; display:inline-flex; align-items:center; justify-content:center; color:#111; flex:none; }
.foot { border-top:1px solid var(--line); padding:6px 10px; flex:none; display:flex; align-items:center; gap:8px; }
.badge { display:inline-flex; font:11px/18px Verdana, sans-serif; border-radius:3px; overflow:hidden; user-select:none; }
.badge > span { padding:0 6px; display:inline-flex; align-items:center; gap:3px; }
.badge .bl { background:var(--badge-label); color:var(--on-badge); } .badge .br { background:var(--badge-count); color:var(--on-badge); }
/* Badge fills: the state tone, darkened where a theme needs it for 4.5:1 text (--bs-dark, --bf-dark). */
.badge .bs { background:color-mix(in srgb, black var(--bs-dark), var(--ok)); color:var(--on-tone); }
.badge .bf { background:color-mix(in srgb, black var(--bf-dark), var(--block)); color:var(--on-tone); }
.roll { display:inline-flex; height:18px; overflow:hidden; font-variant-numeric:tabular-nums; }
.roll .col { display:inline-flex; flex-direction:column; }
.roll .col span { height:18px; line-height:18px; }
.hist { color:var(--dim); font-size:11px; cursor:pointer; margin-left:auto; white-space:nowrap; background:none; border:none; font-family:inherit; }
.hist:hover { color:var(--hi); }
.histp { border-top:1px solid var(--line); max-height:180px; overflow:auto; padding:4px 10px; flex:none; }
.dr { display:flex; gap:6px; padding:2px 0; color:var(--txt); align-items:center; font-size:11px; min-width:0; }
.dr .dm { color:var(--dim); margin-left:auto; white-space:nowrap; }
.dr .lnk { color: var(--vscode-textLink-foreground, #6cb6ff); cursor:pointer; background:none; border:none; font:inherit; padding:0; }
.why { color:var(--block); font-size:10.5px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; min-width:0; }
.card { border:1px solid var(--line); border-radius:6px; padding:8px 10px; margin-bottom:8px; background:var(--rib); font-size:12px; }
.card-h { display:flex; align-items:center; margin-bottom:6px; }
.part { display:flex; gap:8px; align-items:flex-start; padding:4px 0; }
.part .ps { width:14px; color:var(--dim); } .part .ps.ok { color:var(--ok); }
.part .pt { flex:1; min-width:0; }
.dim { color:var(--dim); font-size:11px; }
.cmds { font-family:var(--mono); font-size:11px; background: var(--vscode-textCodeBlock-background, #1b1b1b); border-radius:4px; padding:4px 6px; white-space:pre-wrap; word-break:break-all; margin:4px 0; }
.pop { position:absolute; left:10px; bottom:38px; width:300px; background: var(--vscode-editorWidget-background, #252526); border:1px solid var(--line); border-radius:8px; box-shadow:0 8px 28px #000a; padding:10px 12px; z-index:4; }
.pop h4 { margin:0 0 6px; font-size:12px; color:var(--hi); }
.card-stats { display:grid; grid-template-columns:1fr 1fr; gap:6px 12px; margin-bottom:8px; }
.card-stats .k { color:var(--dim); font-size:10.5px; text-transform:uppercase; letter-spacing:.04em; }
.card-stats .val { color:var(--hi); font-size:16px; font-weight:700; font-variant-numeric:tabular-nums; }
.pop .md { font-family:var(--mono); font-size:10px; color:var(--dim); background: var(--vscode-textCodeBlock-background, #1b1b1b); border-radius:4px; padding:4px 6px; word-break:break-all; margin-bottom:6px; }
.badge { cursor:pointer; }
/* Quiet time fades to grey with age (ageTone 1..3). */
.inl.age-1 { color:color-mix(in srgb, var(--now-step) 60%, #6a6a6a); } .inl.age-2 { color:color-mix(in srgb, var(--now-step) 30%, #6a6a6a); } .inl.age-3 { color:#6a6a6a; }
.hidn { font-size:11px; color:var(--dim); margin:0 0 6px; }
.lnk { color: var(--vscode-textLink-foreground, #6cb6ff); cursor:pointer; background:none; border:none; font:inherit; padding:0; }
/* Row actions: over the end of the line, on hover or keyboard focus, so they take no room otherwise. */
.racts { position:absolute; right:4px; top:3px; display:flex; gap:2px; align-items:center; padding-left:18px; background:linear-gradient(90deg, transparent, var(--hover) 16px); opacity:0; transition:opacity .1s; }
.rib:hover .racts, .rib:focus-within .racts, .racts.held { opacity:1; }
.obtn { background:none; border:1px solid var(--line); color:var(--txt); border-radius:4px; font:inherit; font-size:11px; padding:0 6px; cursor:pointer; white-space:nowrap; }
.obtn:hover, .racts .ib:hover { color:var(--hi); background:var(--hover); }
.racts .ib { display:inline-flex; align-items:center; }
.ib.on { color:var(--hi); }
.i16 { width:14px; height:14px; } .i12 { width:12px; height:12px; }
.menu { position:absolute; right:6px; top:24px; z-index:5; min-width:200px; background: var(--vscode-menu-background, #252526); border:1px solid var(--vscode-menu-border, #454545); border-radius:5px; box-shadow:0 6px 18px #0008; padding:4px 0; }
.menu hr { border:none; border-top:1px solid var(--vscode-menu-separatorBackground, #454545); margin:4px 0; }
.mi { display:flex; align-items:center; gap:8px; width:100%; text-align:left; background:none; border:none; color: var(--vscode-menu-foreground, #ccc); font:inherit; font-size:12px; padding:4px 12px; cursor:pointer; }
.mi:hover:not(:disabled), .mi:focus-visible { background: var(--vscode-menu-selectionBackground, #04395e); color: var(--vscode-menu-selectionForeground, #fff); outline:none; }
.mi:disabled { opacity:.45; cursor:default; }
.mi.dng { color:var(--block); }
/* Expanded ribbon: small chips, only for what was reported. */
/* The claude.ai page row: a link, a note, or a button. */
.det .pgrow { margin-top:6px; }
.det .pgrow a { color: var(--vscode-textLink-foreground, #3794ff); }
.det .pglink { background:none; border:none; padding:0; font:inherit; color: var(--vscode-textLink-foreground, #3794ff); cursor:pointer; }
.det .pglink:hover { text-decoration:underline; }
/* Chrome profile: ✎ <default> after the link, and the inline picker under it. */
.ppedit { background:none; border:none; padding:0 2px; font:inherit; font-size:11px; color:var(--dim); cursor:pointer; }
.ppedit:hover { color:var(--hi); }
.det .pglink:focus-visible, .ppedit:focus-visible { outline:1px solid var(--focus); outline-offset:1px; }
.ppick { margin-top:6px; padding:8px 10px; border:1px solid var(--line); border-radius:5px; background: var(--vscode-editorWidget-background, #252526); font-size:12px; }
.pptitle { color:var(--hi); margin-bottom:4px; }
.ppopts { display:flex; flex-direction:column; gap:2px; margin-bottom:6px; }
.ppopt, .ppmem { display:flex; align-items:center; gap:6px; cursor:pointer; min-width:0; }
.ppopt input, .ppmem input { margin:0; flex:none; }
.ppopt span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.ppmem { color:var(--dim); margin-bottom:8px; }
.ppbtns { display:flex; gap:6px; }
.det .chips { display:flex; flex-wrap:wrap; gap:4px 6px; align-items:center; margin-bottom:4px; }
.ch { display:inline-flex; align-items:center; gap:4px; font-size:10.5px; color:var(--txt); background: var(--vscode-badge-background, #2f2f2f); border-radius:9px; padding:0 7px; line-height:16px; white-space:nowrap; max-width:100%; overflow:hidden; text-overflow:ellipsis; }
.ch b { color:var(--hi); font-weight:600; }
.ch.err { color:var(--block); }
.ch .pb { width:46px; }
.subs { margin-top:4px; }
/* Archived: the state it ended in, the row dimmed. */
.rh.arch-h { margin-top:12px; }
.rib.cl { opacity:.6; border-left-color:#555; }
.rib.cl .ico { opacity:.7; }
.rib.cl .name { font-weight:500; }
.rib.cl .inl { color:var(--dim); font-family:inherit; }
.restore { flex:none; display:inline-flex; gap:4px; align-items:center; background:none; border:1px solid var(--line); color:var(--txt); border-radius:4px; font:inherit; font-size:11px; padding:0 6px; cursor:pointer; }
.restore:hover { color:var(--hi); background:var(--hover); }
.toast { position:absolute; left:10px; right:10px; bottom:40px; z-index:6; display:flex; gap:8px; align-items:center; background: var(--vscode-notifications-background, #252526); border:1px solid var(--vscode-notifications-border, #454545); border-radius:5px; padding:6px 10px; font-size:12px; box-shadow:0 6px 18px #0008; }
.toast .ti { color:var(--dim); display:inline-flex; }
.toast .tt { flex:1; min-width:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
/* Session card: needs-you pill on the head, then the sub line (repo · place · % done); the place truncates first. */
.pill { flex:none; font-size:10.5px; line-height:15px; padding:0 6px; border-radius:8px; color:var(--review); background:color-mix(in srgb, var(--review) 12%, transparent); white-space:nowrap; }
.rib > .task { font-size:11px; color:var(--dim); padding-left:24px; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; white-space:pre-line; }
.sub { display:flex; min-width:0; font-size:11px; color:var(--dim); white-space:pre; padding-left:24px; }
.sub > span { flex:none; }
.sub > .sw { flex:0 1 auto; min-width:0; overflow:hidden; text-overflow:ellipsis; }
.hcard .ol { padding-left:24px; }
${CARD_STYLES}`;
