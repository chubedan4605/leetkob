import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startLiveRefresh } from "./lib/live-refresh.js";

describe("startLiveRefresh (status changes show up without a reload)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("keeps fetching after every submission has a verdict and surfaces a new status", async () => {
    // API state the student page reads; TA publishes between two ticks.
    const api = { published: false };
    let shown = "not published";
    const refresh = async () => {
      shown = api.published ? "published" : "not published";
    };
    const stop = startLiveRefresh(refresh, 5000, { hidden: false });
    await vi.advanceTimersByTimeAsync(5000);
    expect(shown).toBe("not published");
    api.published = true;
    await vi.advanceTimersByTimeAsync(5000);
    expect(shown).toBe("published");
    stop();
  });

  it("pauses while the tab is hidden and stops after cleanup", async () => {
    const refresh = vi.fn();
    const doc = { hidden: true };
    const stop = startLiveRefresh(refresh, 1000, doc);
    await vi.advanceTimersByTimeAsync(3000);
    expect(refresh).not.toHaveBeenCalled();
    doc.hidden = false;
    await vi.advanceTimersByTimeAsync(1000);
    expect(refresh).toHaveBeenCalledTimes(1);
    stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
