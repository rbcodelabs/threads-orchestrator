import { describe, expect, it, vi } from 'vitest';
import { HeartbeatService, PORTFOLIO_HEARTBEAT_PROMPT, PROJECT_HEARTBEAT_PROMPT } from '../HeartbeatService';
import type { ClaudeThreadsApiV1, OrchestratorSnapshot } from '../ClaudeThreadsApiTypes';

const portfolio = { id: 'portfolio', kind: 'portfolio', threadId: 'tp', title: 'Portfolio' } as OrchestratorSnapshot;
const projA = { id: 'project:a', kind: 'project', projectId: 'a', threadId: 'ta', title: 'A', enabled: true } as OrchestratorSnapshot;
const projB = { id: 'project:b', kind: 'project', projectId: 'b', threadId: '', title: 'B', enabled: false } as OrchestratorSnapshot;
const projNoFlag = { id: 'project:c', kind: 'project', projectId: 'c', threadId: 'tc', title: 'C' } as OrchestratorSnapshot;

function setup(list: OrchestratorSnapshot[] | (() => Promise<OrchestratorSnapshot[]>), dispatch?: (t: { id: string }, i: unknown) => Promise<{ runId: string }>, intervalMs = 3_600_000, tickTimeoutMs?: number) {
  const dispatchFn = vi.fn(dispatch ?? (async () => ({ runId: 'r' })));
  const api = { orchestrators: { list: vi.fn(typeof list === 'function' ? list : async () => list), dispatch: dispatchFn } } as unknown as ClaudeThreadsApiV1;
  let tick: (() => void) | null = null;
  const cleared: unknown[] = [];
  const intervals: number[] = [];
  const onError = vi.fn(); const onWarn = vi.fn();
  const service = new HeartbeatService(api, {
    intervalMs, onError, onWarn, tickTimeoutMs,
    setIntervalFn: (cb, ms) => { tick = cb; intervals.push(ms); return 'handle'; },
    clearIntervalFn: h => { cleared.push(h); tick = null; },
  });
  const fire = async () => { tick?.(); await new Promise(r => setTimeout(r, 0)); await new Promise(r => setTimeout(r, 0)); };
  return { service, api, dispatch: dispatchFn, fire, cleared, intervals, onError, onWarn, hasTimer: () => tick !== null, trigger: () => { tick?.(); } };
}

describe('HeartbeatService', () => {
  it.each([['portfolio', PORTFOLIO_HEARTBEAT_PROMPT], ['project', PROJECT_HEARTBEAT_PROMPT]])('%s heartbeat prompt tells the orchestrator to load the skill first, exactly once', (_name, prompt) => {
    expect(prompt.startsWith('First load the thread-orchestrator skill. Heartbeat:')).toBe(true);
    expect(prompt.split('First load the thread-orchestrator skill').length - 1).toBe(1);
    expect(prompt.indexOf('First load the thread-orchestrator skill')).toBeLessThan(prompt.indexOf('Do not reopen'));
  });

  it('builds the slimmed Option B portfolio and project heartbeat prompts', () => {
    const shared = 'Do not reopen concluded work whose updatedAt is unchanged; skip working/isRunning threads and cap deep message reviews (threads_get / threads_get_messages) at 6 changed threads per pass, noting any remaining unreviewed count for the next pass. Act as manager, never worker: delegate repository work to visible Agent Board worker threads instead of editing files or running shell commands yourself. Stage a proposed reply for every thread in your scope waiting on Rick that has a clear recommendation and a sufficient goal (never send it; never stage a bare go-ahead to merge, deploy, release, delete data, spend money or send anything outward-facing that cannot be recalled, unless Rick has already authorized that exact action), post a decision for genuine forks and keep at most one pending item per thread: a decision or a staged reply, never both; read proposedReply and pendingDecisions first, and stage or post only if the manager notes do not already show you staged or posted for the current updatedAt, and lead the report with new or changed threads needing Rick and what is staged; prepare every item needing Rick as one click (a staged reply with a recommendation, or one decision) before you report it, since an unprepared item in a report is a failure; report only items that are new or whose state changed since your last report, never re-list an unchanged item, and if older items are still pending end with one line: "N still pending, see board."; list an item as waiting only if a threads_get in this pass shows proposedReply or pendingDecisions, never carrying an item over from notes, memory or another orchestrator\'s summary; never report "nothing needs action" about a new or unverified item that is waiting or has a staged reply, and when nothing is new say "Nothing new." plus the pending line if N>0. Heartbeat report: at most 8 lines, one line per item, at most 5 items, then "plus N more". Event ping report: at most 3 lines. No tables, no recaps, no thread history.';
    expect(PORTFOLIO_HEARTBEAT_PROMPT).toBe(`First load the thread-orchestrator skill. Heartbeat: call threads_list({ view: "triage" }) (fall back to threads_list() on older hosts) to reconcile activity missed by targeted event reviews across all threads. Project threads belong to their Project orchestrators, so stage only for unassigned threads and report Project-level summaries. ${shared}`);
    expect(PROJECT_HEARTBEAT_PROMPT).toBe(`First load the thread-orchestrator skill. Heartbeat: call threads_list({ view: "triage" }) (fall back to threads_list() on older hosts) to reconcile Project activity missed by targeted event reviews. ${shared} If you have notify_portfolio, tell the Portfolio about anything new that is waiting on Rick, finished, shipped, failed, or has a decision posted, and send nothing when nothing changed.`);
  });

  it('both heartbeat prompts carry the identical one-pending-item rule', () => {
    const rule = 'keep at most one pending item per thread: a decision or a staged reply, never both; read proposedReply and pendingDecisions first, and stage or post only if the manager notes do not already show you staged or posted for the current updatedAt';
    expect(PORTFOLIO_HEARTBEAT_PROMPT).toContain(rule);
    expect(PROJECT_HEARTBEAT_PROMPT).toContain(rule);
  });

  it('arms one interval timer with the configured period and does not fire immediately', () => {
    const t = setup([portfolio], undefined, 5 * 60_000);
    t.service.start();
    t.service.start();
    expect(t.intervals).toEqual([5 * 60_000]);
    expect(t.dispatch).not.toHaveBeenCalled();
  });

  it('on each tick pings the Portfolio and every enabled Project with queueIfBusy; skips disabled/threadless ones', async () => {
    const t = setup([portfolio, projA, projB, projNoFlag]);
    t.service.start();
    await t.fire();
    expect(t.dispatch.mock.calls).toEqual([
      [{ id: 'portfolio' }, { prompt: PORTFOLIO_HEARTBEAT_PROMPT, queueIfBusy: true }],
      [{ id: 'project:a' }, { prompt: PROJECT_HEARTBEAT_PROMPT, queueIfBusy: true }],
      [{ id: 'project:c' }, { prompt: PROJECT_HEARTBEAT_PROMPT, queueIfBusy: true }],
    ]);
  });

  it('does not create a Portfolio orchestrator that does not exist yet (core parity: no thread, no heartbeat)', async () => {
    const t = setup([projA]);
    t.service.start();
    await t.fire();
    expect(t.dispatch.mock.calls.map(c => (c[0] as { id: string }).id)).toEqual(['project:a']);
  });

  it('one failed dispatch does not stop the others and is reported', async () => {
    const t = setup([portfolio, projA], async target => { if (target.id === 'portfolio') throw new Error('nope'); return { runId: 'r' }; });
    t.service.start();
    await t.fire();
    expect(t.dispatch).toHaveBeenCalledTimes(2);
    expect(t.onError).toHaveBeenCalledTimes(1);
  });

  it('a failing list is reported and the next tick still runs', async () => {
    let fail = true;
    const t = setup(async () => { if (fail) throw new Error('list failed'); return [portfolio]; });
    t.service.start();
    await t.fire();
    expect(t.onError).toHaveBeenCalledTimes(1);
    fail = false;
    await t.fire();
    expect(t.dispatch).toHaveBeenCalledTimes(1);
  });

  it('skips a tick while the previous one is still in flight', async () => {
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    const t = setup([portfolio], async () => { await gate; return { runId: 'r' }; });
    t.service.start();
    await t.fire();
    await t.fire();
    expect(t.dispatch).toHaveBeenCalledTimes(1);
    release();
    await new Promise(r => setTimeout(r, 0));
    await t.fire();
    expect(t.dispatch).toHaveBeenCalledTimes(2);
  });

  it('stop clears the timer and an in-flight tick never dispatches afterwards', async () => {
    let release!: (v: OrchestratorSnapshot[]) => void;
    const t = setup(() => new Promise<OrchestratorSnapshot[]>(r => { release = r; }));
    t.service.start();
    await t.fire();
    t.service.stop();
    expect(t.cleared).toEqual(['handle']);
    release([portfolio, projA]);
    await new Promise(r => setTimeout(r, 0));
    expect(t.dispatch).not.toHaveBeenCalled();
    expect(() => t.service.stop()).not.toThrow();
  });

  it('a hung tick is abandoned after the per-tick timeout so later ticks run, and the hung tick dispatches nothing more', async () => {
    vi.useFakeTimers();
    try {
      let hang = true;
      let releaseHung!: (v: OrchestratorSnapshot[]) => void;
      const t = setup(() => hang ? new Promise<OrchestratorSnapshot[]>(r => { releaseHung = r; }) : Promise.resolve([portfolio]), undefined, 3_600_000, 120_000);
      t.service.start();
      t.trigger();
      await vi.advanceTimersByTimeAsync(119_000);
      expect(t.onWarn).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(t.onWarn).toHaveBeenCalledTimes(1);
      hang = false;
      t.trigger();
      await vi.advanceTimersByTimeAsync(0);
      expect(t.dispatch).toHaveBeenCalledTimes(1);
      releaseHung([portfolio, projA]);
      await vi.advanceTimersByTimeAsync(0);
      expect(t.dispatch).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });

  it('a restart (stop + new service) during an in-flight tick lets the old service dispatch nothing further', async () => {
    let release!: (v: OrchestratorSnapshot[]) => void;
    const old = setup(() => new Promise<OrchestratorSnapshot[]>(r => { release = r; }));
    old.service.start();
    await old.fire();
    old.service.stop();
    const fresh = setup([portfolio]);
    fresh.service.start();
    release([portfolio, projA]);
    await new Promise(r => setTimeout(r, 0));
    expect(old.dispatch).not.toHaveBeenCalled();
    await fresh.fire();
    expect(fresh.dispatch).toHaveBeenCalledTimes(1);
  });
});

describe('heartbeat shared rules: one-click, new-only, length budget', () => {
  it.each([['portfolio', PORTFOLIO_HEARTBEAT_PROMPT], ['project', PROJECT_HEARTBEAT_PROMPT]])('%s prompt carries the proactive report rules', (_n, prompt) => {
    expect(prompt).toContain('prepare every item needing Rick as one click');
    expect(prompt).toContain('an unprepared item in a report is a failure');
    expect(prompt).toContain('report only items that are new or whose state changed since your last report, never re-list an unchanged item');
    expect(prompt).toContain('"N still pending, see board."');
    expect(prompt).toContain('list an item as waiting only if a threads_get in this pass shows proposedReply or pendingDecisions');
    expect(prompt).toContain('Heartbeat report: at most 8 lines, one line per item, at most 5 items, then "plus N more". Event ping report: at most 3 lines. No tables, no recaps, no thread history.');
  });
});
