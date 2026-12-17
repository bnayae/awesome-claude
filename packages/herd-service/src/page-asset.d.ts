// Virtual module resolved by esbuild.mjs to the built session page script (packages/webview-session-page).
declare module 'session-page-bundle' {
  const script: string;
  export default script;
}

// Virtual module resolved by esbuild.mjs to the task page template (claude-plugins/herd/skills/monitor/assets/monitor.html).
declare module 'monitor-template' {
  const template: string;
  export default template;
}

// Virtual module built by esbuild.mjs from the @fontsource IBM Plex packages.
declare module 'page-fonts' {
  const fonts: import('./page-shell.js').PageFonts;
  export default fonts;
}
