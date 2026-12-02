/**
 * HeartbeatService: periodically asks the Portfolio orchestrator and every
 * enabled Project orchestrator to reconcile activity missed by event wake-ups.
 *
 * Replaces Agent Threads' removed heartbeat cron items (same prompts, same
 * interval default). A timer is used on purpose: the heartbeat is by
 * definition the time-based backstop for missed events, so there is no
 * SDK/API event to subscribe to instead. One timer, cleared on stop.
 *
 * Like core, it never creates an orchestrator: no thread, no heartbeat.
 */
import type { ClaudeThreadsApiV1 } from './ClaudeThreadsApiTypes';
import { LOAD_SKILL_INSTRUCTION } from './orchestratorPrompts';

const HEARTBEAT_SHARED_RULES = 'Do not reopen concluded work whose updatedAt is unchanged; skip working/isRunning threads and cap deep message reviews (threads_get / threads_get_messages) at 6 changed threads per pass, noting any remaining unreviewed count for the next pass. Act as manager, never worker: delegate repository work to visible Agent Board worker threads instead of editing files or running shell commands yourself. Stage a proposed reply for every thread in your scope waiting on Rick that has a clear recommendation and a sufficient goal (never send it; never stage a bare go-ahead to merge, deploy, release, delete data, spend money or send anything outward-facing that cannot be recalled, unless Rick has already authorized that exact action), post a decision for genuine forks and keep at most one pending item per thread: a decision or a staged reply, never both; read proposedReply and pendingDecisions first, and stage or post only if the manager notes do not already show you staged or posted for the current updatedAt, and lead the report with new or changed threads needing Rick and what is staged; prepare every item needing Rick as one click (a staged reply with a recommendation, or one decision) before you report it, since an unprepared item in a report is a failure; report only items that are new or whose state changed since your last report, never re-list an unchanged item, and if older items are still pending end with one line: "N still pending, see board."; list an item as waiting only if a threads_get in this pass shows proposedReply or pendingDecisions, never carrying an item over from notes, memory or another orchestrator\'s summary; never report "nothing needs action" about a new or unverified item that is waiting or has a staged reply, and when nothing is new say "Nothing new." plus the pending line if N>0. Heartbeat report: at most 8 lines, one line per item, at most 5 items, then "plus N more". Event ping report: at most 3 lines. No tables, no recaps, no thread history.';

export const PORTFOLIO_HEARTBEAT_PROMPT = `${LOAD_SKILL_INSTRUCTION} Heartbeat: call threads_list({ view: "triage" }) (fall back to threads_list() on older hosts) to reconcile activity missed by targeted event reviews across all threads. Project threads belong to their Project orchestrators, so stage only for unassigned threads and report Project-level summaries. ${HEARTBEAT_SHARED_RULES}`;
export const PROJECT_HEARTBEAT_PROMPT = `${LOAD_SKILL_INSTRUCTION} Heartbeat: call threads_list({ view: "triage" }) (fall back to threads_list() on older hosts) to reconcile Project activity missed by targeted event reviews. ${HEARTBEAT_SHARED_RULES} If you have notify_portfolio, tell the Portfolio about anything new that is waiting on Rick, finished, shipped, failed, or has a decision posted, and send nothing when nothing changed.`;
export const DEFAULT_HEARTBEAT_MINUTES = 60;
export const MIN_HEARTBEAT_MINUTES = 5;
export const MAX_HEARTBEAT_MINUTES = 1440;
const DEFAULT_TICK_TIMEOUT_MS = 120_000;

/** Non-numbers fall back to the default; out-of-range values clamp (below 5 -> 5, above 1440 -> 1440). */
export function heartbeatIntervalMs(minutes: unknown): number {
  const m = typeof minutes === 'number' && Number.isFinite(minutes) ? minutes : DEFAULT_HEARTBEAT_MINUTES;
  return Math.min(MAX_HEARTBEAT_MINUTES, Math.max(MIN_HEARTBEAT_MINUTES, m)) * 60_000;
}

export interface HeartbeatOptions {
  intervalMs: number;
  /** A tick running longer than this is abandoned so one hung call cannot stall later ticks. Default 2 minutes. */
  tickTimeoutMs?: number;
  setIntervalFn?: (cb: () => void, ms: number) => unknown;
  clearIntervalFn?: (handle: unknown) => void;
  onWarn?: (message: string) => void;
  onError?: (error: unknown) => void;
}

export class HeartbeatService {
  private handle: unknown = null;
  private running = false;
  private inFlight = false;
  private tickSeq = 0;
  /** Bumped on stop() so an in-flight tick never dispatches afterwards. */
  private epoch = 0;

  constructor(private readonly api: ClaudeThreadsApiV1, private readonly options: HeartbeatOptions) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    const set = this.options.setIntervalFn ?? ((cb, ms) => setInterval(cb, ms));
    this.handle = set(() => { void this.tick(); }, this.options.intervalMs);
  }

  stop(): void {
    this.epoch++;
    if (!this.running) return;
    this.running = false;
    const clear = this.options.clearIntervalFn ?? (h => clearInterval(h as ReturnType<typeof setInterval>));
    clear(this.handle);
    this.handle = null;
  }

  private async tick(): Promise<void> {
    if (this.inFlight || !this.running) return;
    this.inFlight = true;
    const epoch = this.epoch;
    const tickId = ++this.tickSeq;
    const isCurrent = () => epoch === this.epoch && tickId === this.tickSeq;
    const watchdog = setTimeout(() => {
      if (tickId !== this.tickSeq) return;
      this.tickSeq++; // invalidates the hung tick: it can dispatch nothing more
      this.inFlight = false;
      this.options.onWarn?.('Orchestrator heartbeat tick timed out and was abandoned');
    }, this.options.tickTimeoutMs ?? DEFAULT_TICK_TIMEOUT_MS);
    try {
      const orchestrators = await this.api.orchestrators.list();
      for (const o of orchestrators) {
        if (!isCurrent()) return;
        if (!o.threadId || o.enabled === false) continue;
        const prompt = o.kind === 'portfolio' ? PORTFOLIO_HEARTBEAT_PROMPT : PROJECT_HEARTBEAT_PROMPT;
        try {
          await this.api.orchestrators.dispatch({ id: o.id }, { prompt, queueIfBusy: true });
        } catch (error) {
          if (isCurrent()) this.options.onError?.(error);
        }
      }
    } catch (error) {
      if (isCurrent()) this.options.onError?.(error);
    } finally {
      clearTimeout(watchdog);
      if (tickId === this.tickSeq) this.inFlight = false;
    }
  }
}
