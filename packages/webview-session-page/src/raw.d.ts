// Vite and Vitest load `?raw` imports as the file's text. Tests use it to read the monitor template.
declare module '*?raw' {
  const text: string;
  export default text;
}
