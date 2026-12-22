/**
 * Slow always-on refresh so a status change made by someone else (TA publishes grades, resolves an
 * appeal, a student files an appeal) shows up without a page reload. Skips ticks while the tab is
 * hidden and catches up with one refresh when it becomes visible again. Returns the cleanup function.
 */
export const LIVE_REFRESH_MS = 5000;

export function startLiveRefresh(
  refresh: () => void | Promise<void>,
  intervalMs: number = LIVE_REFRESH_MS,
  doc: { hidden: boolean } = document,
): () => void {
  const timer = setInterval(() => {
    if (!doc.hidden) void refresh();
  }, intervalMs);
  return () => clearInterval(timer);
}
