/**
 * Holds messages for the webview until it says `ready`. A message posted to a webview whose
 * script has not loaded yet is lost, for example the focus target of the status bar click.
 */
export class HostQueue<T> {
  private pending: T[] = [];
  private sender: ((message: T) => void) | undefined;

  send(message: T): void {
    if (this.sender === undefined) this.pending.push(message);
    else this.sender(message);
  }

  ready(sender: (message: T) => void): void {
    this.sender = sender;
    const queued = this.pending;
    this.pending = [];
    for (const message of queued) sender(message);
  }

  /** The webview reloaded: queue again until its next `ready`. */
  reset(): void {
    this.sender = undefined;
  }
}
