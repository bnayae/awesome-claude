import * as vscode from 'vscode';

/** The addresses that Herd opens while `run` runs. No browser opens: VS Code lets a test replace this function. */
export async function openedBy(run: () => void | Promise<void>): Promise<string[]> {
  const opened: string[] = [];
  const real = Object.getOwnPropertyDescriptor(vscode.env, 'openExternal');
  if (real === undefined) throw new Error('no openExternal');
  Object.defineProperty(vscode.env, 'openExternal', { ...real, value: (uri: vscode.Uri) => { opened.push(uri.toString(true)); return Promise.resolve(true); } });
  try {
    await run();
  } finally {
    Object.defineProperty(vscode.env, 'openExternal', real);
  }
  return opened;
}
