/** A Chrome profile the user can open a task page in. `dir` is Chrome's profile directory name. */
export interface ChromeProfile {
  readonly dir: string;
  readonly name: string;
  readonly email?: string;
}
