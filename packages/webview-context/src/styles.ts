/**
 * Catalog styles, from the approved mockup (docs/design/context-catalog-mockup.html), mapped to VS Code theme variables.
 * Loaded as a constructable stylesheet, so the webview CSP needs no inline styles.
 */
export const STYLES = `
:root { --amber:#e2b86f; --blue:#2f6fbf; --red:#f2a0a0; --redbg:#4a2b2b; --star:#f2c94c;
  --txt: var(--vscode-foreground, #cccccc); --dim: var(--vscode-descriptionForeground, #888);
  --hi: var(--vscode-editor-foreground, #eee); --panel: var(--vscode-sideBar-background, #252526);
  --line: var(--vscode-panel-border, #333); --hover: var(--vscode-list-hoverBackground, #2a2d2e);
  --focus: var(--vscode-focusBorder, #3794ff); --mono: var(--vscode-editor-font-family, Menlo, Consolas, monospace);
  --input: var(--vscode-input-background, #2a2a2a); }
* { box-sizing:border-box; }
body { margin:0; background: var(--vscode-editor-background, #1e1e1e); color:var(--txt); font: var(--vscode-font-size, 13px)/1.45 var(--vscode-font-family, -apple-system, "Segoe UI", sans-serif); }
herd-context-catalog { display:block; position:relative; max-width:900px; margin:0 auto; }
button { font:inherit; color:inherit; cursor:pointer; }
button:disabled { cursor:default; }
.bar { padding:8px 10px; border-bottom:1px solid var(--line); display:flex; gap:6px; align-items:center; flex-wrap:wrap; position:relative; }
.q { background:var(--input); border:1px solid var(--focus); color: var(--vscode-input-foreground, #eee); border-radius:4px; padding:5px 8px; flex:1; min-width:140px; font:inherit; }
.sortb { background:var(--input); border:1px solid var(--line); border-radius:4px; padding:3px 8px; font-size:11.5px; color:var(--hi); white-space:nowrap; }
.chip { background:var(--vscode-button-secondaryBackground, #2d2d2d); border:1px solid var(--line); border-radius:12px; padding:1px 9px; font-size:11px; color:var(--dim); white-space:nowrap; }
.chip.on { background: var(--vscode-button-background, #0e3a66); border-color:var(--focus); color: var(--vscode-button-foreground, #fff); }
.chip .n { margin-left:3px; opacity:.75; }
.sep { color:var(--line); }
.menu, .picker { position:absolute; right:10px; top:38px; min-width:260px; max-width:360px; background: var(--vscode-editorWidget-background, #252526); border:1px solid var(--line); border-radius:6px; box-shadow:0 8px 24px #000a; z-index:3; font-size:12px; max-height:320px; overflow:auto; }
.picker { right:auto; left:10px; top:74px; }
.picker input { width:calc(100% - 12px); margin:6px; background:var(--input); border:1px solid var(--focus); color:var(--hi); border-radius:4px; padding:3px 6px; font:inherit; }
.opt, .clr { display:flex; gap:8px; align-items:baseline; width:100%; text-align:left; background:none; border:none; padding:5px 10px; }
.opt:hover, .clr:hover, .opt.sel { background: var(--vscode-list-activeSelectionBackground, #04395e); }
.opt small { color:var(--dim); font-size:10.5px; margin-left:auto; text-align:right; }
.favh { display:flex; width:100%; padding:4px 10px; font-size:10.5px; color:var(--dim); text-transform:uppercase; letter-spacing:.05em; background:var(--panel); border:none; text-align:left; }
.grp { padding:4px 10px; font-size:10.5px; color:var(--dim); text-transform:uppercase; letter-spacing:.05em; background:var(--panel); }
.shelf { border-bottom:1px solid var(--line); background: var(--vscode-sideBarSectionHeader-background, #1b1d22); }
.row { border-bottom:1px solid var(--line); }
.row.inactive .name { opacity:.6; }
.row.busy { opacity:.6; }
.l1 { display:flex; gap:8px; align-items:center; padding:6px 10px; cursor:pointer; min-width:0; }
.l1:hover { background:var(--hover); }
.star { background:none; border:none; padding:0; color:var(--star); }
.star.off { color:var(--dim); }
.kind { font-size:10px; text-transform:uppercase; letter-spacing:.05em; border-radius:3px; padding:0 5px; min-width:44px; text-align:center; }
.k-plugin { background:#2b3a55; color:#9cc3ff; } .k-skill { background:#2d4a3a; color:#8fe0b0; } .k-mcp { background:#4a3a2b; color:#f2c38b; } .k-agent { background:#45304d; color:#d9a8ef; } .k-hook { background:#3a3a3a; color:#c8c8c8; }
.name { color:var(--hi); font-weight:600; white-space:nowrap; }
.via { color:var(--dim); font-size:11px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.sp { flex:1; }
.metric { color:#e2b86f; font-size:11px; font-variant-numeric:tabular-nums; white-space:nowrap; min-width:92px; text-align:right; }
.cost { color:var(--dim); font-size:11px; font-variant-numeric:tabular-nums; white-space:nowrap; min-width:60px; text-align:right; }
.rownote { font-size:11px; white-space:nowrap; color:var(--dim); }
.rownote.error { color:var(--red); white-space:normal; }
.saving { font-size:11px; white-space:nowrap; color:var(--dim); }
.st { display:inline-flex; border:1px solid var(--line); border-radius:4px; flex:none; font-size:10px; }
/* 14px here plus the 8px gap of .l1 makes the owner's 22px between the scope buttons and Undo. */
.undo { display:inline-flex; align-items:center; gap:4px; flex:none; margin-left:14px; padding:0; border:none; background:none; color:var(--dim); font-size:11px; white-space:nowrap; }
.undo svg { width:13px; height:13px; fill:none; stroke:currentColor; stroke-width:2; stroke-linecap:round; stroke-linejoin:round; }
.undo:hover, .undo:focus-visible { color:var(--amber); text-decoration:underline; }
.undo:focus-visible { outline:1px solid var(--focus); outline-offset:2px; }
.seg { position:relative; display:inline-flex; }
.seg > button { background:none; border:none; padding:0 7px; color:var(--dim); font:inherit; }
.st .seg + .seg > button { border-left:1px solid var(--line); }
.st .seg:first-child > button { border-radius:3px 0 0 3px; }
.st .seg:last-child > button { border-radius:0 3px 3px 0; }
.st .seg:only-child > button { border-radius:3px; }
.seg > button.on { background:var(--blue); color:#fff; }
.seg > button.off { background:var(--redbg); color:var(--red); }
.seg > button.locked { opacity:.5; }
.seg > button.dis { opacity:.45; }
.smenu { position:absolute; right:0; top:100%; margin-top:2px; min-width:150px; background: var(--vscode-editorWidget-background, #252526); border:1px solid var(--line); border-radius:6px; box-shadow:0 8px 24px #000a; z-index:5; font-size:12px; padding:2px 0; }
.detail .smenu { right:auto; left:0; }
.mi { display:flex; gap:8px; align-items:center; padding:4px 10px; cursor:pointer; white-space:nowrap; }
.mi:hover, .mi:focus { background: var(--vscode-list-activeSelectionBackground, #04395e); }
.mi[aria-disabled="true"] { opacity:.5; cursor:default; }
.mi .ic { width:12px; text-align:center; }
.mi .lb { flex:1; }
.mi .tag { font-size:9.5px; text-transform:uppercase; letter-spacing:.05em; color:var(--dim); border:1px solid var(--line); border-radius:8px; padding:0 5px; }
.info { position:relative; color:var(--dim); cursor:help; }
.info:hover, .info:focus { color:var(--hi); }
.info:hover::after, .info:focus::after { content:attr(data-tip); position:absolute; right:calc(100% + 8px); top:50%; transform:translateY(-50%); width:max-content; max-width:260px; white-space:normal; text-align:left; background: var(--vscode-editorHoverWidget-background, #1f1f1f); color: var(--vscode-editorHoverWidget-foreground, #ddd); border:1px solid var(--line); border-radius:4px; padding:5px 8px; font-size:11px; line-height:1.4; box-shadow:0 4px 12px #000a; z-index:20; pointer-events:none; }
/* A static .info puts the bubble against .smenu, so it starts at the left edge of the menu and sits under it. */
.detail .smenu .info { position:static; }
.detail .info:hover::after, .detail .info:focus::after { right:auto; left:0; top:calc(100% + 4px); transform:none; }
.sline { display:flex; flex-wrap:wrap; gap:10px; align-items:center; margin:3px 0; }
.sline .seg > button { border:1px solid var(--line); border-radius:4px; padding:1px 8px; font-size:11px; }
.tag-blocked { margin-left:6px; font-size:9.5px; text-transform:uppercase; letter-spacing:.05em; color:var(--red); background:var(--redbg); border-radius:8px; padding:0 5px; white-space:nowrap; }
.plink { color:var(--dim); font-size:10.5px; white-space:nowrap; cursor:pointer; text-decoration:underline; margin-right:8px; }
.plink:hover, .plink:focus { color:var(--hi); }
.only { display:inline-flex; gap:6px; align-items:center; color:var(--dim); font-size:10.5px; white-space:nowrap; }
.sw { width:26px; height:14px; border-radius:7px; background:#444; position:relative; flex:none; display:inline-block; }
.sw::after { content:""; position:absolute; top:2px; left:2px; width:10px; height:10px; border-radius:50%; background:#bbb; }
.sw.on { background:var(--blue); } .sw.on::after { left:14px; background:#fff; } .sw.locked { opacity:.35; }
.add, .btn { font-size:11px; border-radius:4px; padding:0 6px; white-space:nowrap; background:none; }
.add { color: var(--vscode-textLink-foreground, #6cb6ff); border:1px solid #2f5f8f; }
.btn { border:1px solid var(--line); padding:2px 8px; background: var(--vscode-button-secondaryBackground, #333); color: var(--vscode-button-secondaryForeground, #ddd); }
.btn.pri { background: var(--vscode-button-background, #0e639c); color: var(--vscode-button-foreground, #fff); border-color:transparent; }
.btn.pri:disabled { opacity:.5; }
.detail { padding:6px 10px 10px 36px; font-size:12px; border-top:1px dashed var(--line); background:var(--panel); }
.detail h5 { margin:8px 0 2px; font-size:10.5px; text-transform:uppercase; letter-spacing:.05em; color:var(--dim); font-weight:500; }
.detail .desc { color:var(--hi); }
.web { display:flex; gap:4px; align-items:baseline; margin:3px 0; font-size:11px; color:var(--dim); }
.web .wl { white-space:nowrap; }
.wlink { background:none; border:none; padding:0; font:inherit; color: var(--vscode-textLink-foreground, #6cb6ff); cursor:pointer; text-decoration:underline; min-width:0; display:inline-flex; gap:.3em; white-space:nowrap; text-align:left; }
.wlink .wu { min-width:0; overflow:hidden; text-overflow:ellipsis; }
.wlink:hover, .wlink:focus { color: var(--vscode-textLink-activeForeground, #6cb6ff); }
.parts { margin:0; padding:0; list-style:none; font-size:11px; }
.parts li { display:flex; gap:8px; }
.parts .pc { margin-left:auto; color:var(--dim); }
.acts { display:flex; gap:6px; margin-top:8px; flex-wrap:wrap; }
.confirm { margin:4px 10px 8px 36px; padding:8px 10px; border:1px solid var(--line); border-radius:6px; background: var(--vscode-editorWidget-background, #252526); font-size:12px; }
.confirm .choices { display:flex; flex-direction:column; gap:2px; margin:6px 0; }
.confirm .choices button { text-align:left; background:none; border:1px solid transparent; border-radius:4px; padding:2px 6px; }
.confirm .choices button.sel { border-color:var(--focus); }
.confirm .choices button:disabled { opacity:.45; }
.confirm .change { margin:3px 0; font-family:var(--mono); font-size:11px; }
.cmd { font-family:var(--mono); font-size:11px; background: var(--vscode-textCodeBlock-background, #1b1b1b); border-radius:4px; padding:4px 6px; word-break:break-all; margin:4px 0; }
.head { display:flex; gap:8px; align-items:center; padding:6px 10px; border-bottom:1px solid var(--line); font-size:11px; color:var(--dim); flex-wrap:wrap; }
.docs { margin-left:auto; background:none; border:none; padding:2px 4px; border-radius:4px; font:inherit; font-size:11px; color:var(--dim); text-decoration:underline; cursor:pointer; }
.docs:hover { color:var(--hi); }
.docs:focus-visible { outline:1px solid var(--focus); outline-offset:1px; }
.head select { background:var(--input); color:var(--hi); border:1px solid var(--line); border-radius:4px; font:inherit; font-size:11px; }
.notes { padding:4px 10px; font-size:11px; color:var(--dim); border-bottom:1px dashed var(--line); }
.more { display:block; margin:8px auto; }
.hint { padding:5px 10px; color:var(--dim); font-size:11px; }
.tgl { display:flex; gap:8px; align-items:center; flex:1; min-width:0; }
.tgl:focus-visible { outline:1px solid var(--focus); outline-offset:1px; }
.empty { color:var(--dim); text-align:center; padding:20px 0; }
`;
