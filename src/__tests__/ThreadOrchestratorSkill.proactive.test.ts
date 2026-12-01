import { describe, expect, it } from 'vitest';
import { THREAD_ORCHESTRATOR_SKILL } from '../ThreadOrchestratorSkill';

const body = THREAD_ORCHESTRATOR_SKILL.content.replace(/\s+/g, ' ');

describe('thread-orchestrator skill: proactive waiting-on-Rick rules', () => {
  it('records what was staged against which updatedAt and never re-stages for the same updatedAt', () => {
    expect(body).toContain('Staged for update: <thread.updatedAt copied exactly | none>');
    expect(body).toContain('never stage again, even if the proposed reply or decision is now gone');
  });

  it('gives goal intake precedence and keeps the Portfolio out of Project threads', () => {
    expect(body).toContain('Goal intake comes first');
    expect(body).toContain('A Portfolio Orchestrator does not stage or post for threads that belong to a Project');
  });

  it('never stages a bare go-ahead for an irreversible action', () => {
    expect(body).toContain('never stage a bare "yes" or "go ahead"');
    expect(body).toContain("Rick's own earlier words authorize this exact action");
  });

  it('allows no-action only for a stale question and says age alone is not stale', () => {
    expect(body).toContain('The one exception is a **stale question**');
    expect(body).toContain('Age alone does not make a question stale.');
  });

  it('lets a decision relay through and marks the thread answered', () => {
    expect(body).toContain('This relay is allowed even though you already posted for that `updatedAt`');
    expect(body).toContain('Staged: answered (decision <id>, relayed)');
    expect(body).toContain('Rick in a direct message to stage or re-stage');
  });

  it('keeps routine drafts out of the irreversible-action rule', () => {
    expect(body).toContain('Routine drafts, local edits, branch pushes, and ordinary replies are not irreversible');
  });

  it('points Rick to Settings when orchestrator management is unavailable', () => {
    expect(body).toContain('Orchestrator management is not available in this context');
    expect(body).toContain('point Rick to Settings → Threads Orchestrator → Orchestrators');
    expect(body).not.toContain('Settings → Orchestrators');
  });

  it('treats legacy notes without the Staged field as none and keeps elevation read-only', () => {
    expect(body).toContain('treat a missing field as `none`');
    expect(body).toContain('it is for reads only');
  });

  it('allows at most one pending item per thread: a decision or a staged reply, never both', () => {
    expect(body).toContain('A thread holds **at most one** pending item for Rick');
    expect(body).toContain('If `pendingDecisions` is non-empty, do not call `threads_set_proposed_reply` for that thread');
    expect(body).toContain('call `threads_clear_proposed_reply` first, then post the decision');
  });

  it('reads proposedReply and pendingDecisions before staging or posting and trusts them over memory', () => {
    expect(body).toContain('Before every `threads_set_proposed_reply` or `threads_post_decision` on a thread');
    expect(body).toContain('That state is authoritative over anything you remember staging or posting');
    expect(body).toContain('Treat the state as unknown only when that tool is missing');
  });

  it('posts the decision first and relays only after the answer, then marks the notes answered', () => {
    expect(body).toContain('post the decision and stage nothing in that turn');
    expect(body).toContain('Only after Rick has answered it');
    expect(body).toContain('`Staged: answered (decision <id>, relayed)`');
  });

  it('puts answer-independent preparation in option descriptions or the report, not a staged reply', () => {
    expect(body).toContain("goes in the decision's option descriptions or in your report, not in a separate staged reply");
  });

  it('does not clear or post over a pending reply that another orchestrator owns', () => {
    expect(body).toContain('A staged reply owned by another orchestrator is not yours to clear');
  });

  it('treats absent proposedReply/pendingDecisions as nothing pending unless threads_post_decision is missing', () => {
    expect(body).toContain('Absent fields mean nothing is pending');
    expect(body).toContain('the host omits `proposedReply` and `pendingDecisions` when nothing is pending');
    expect(body).toContain('Treat the state as **unknown** only when that tool is missing');
    expect(body).toContain('tell Rick plainly that you cannot read pending state on this host');
    expect(body).not.toContain('post a decision only if the manager notes show nothing staged');
    expect(body).not.toContain('treat the pending state as unknown (do not stage or post on a guess');
  });

  it('allows one threads_list read on an event ping before staging or posting', () => {
    expect(body).toContain('the one exception is a single `threads_list()` read to check `proposedReply` and `pendingDecisions`');
  });

  it('relay with no reply needed marks answered and no-action; a needed relay clears a stale reply first', () => {
    expect(body).toContain('only when the thread needs to know it');
    expect(body).toContain('first clear any stale staged reply you own');
    expect(body).toContain('stage nothing and set `Staged: answered (decision <id>)` and `Disposition: no-action`');
  });

  it('gives a moot open decision an escape and counts a decision answer as authorization', () => {
    expect(body).toContain('`threads_clear_decision` for any open decision you posted that is now moot');
    expect(body).toContain('his answer to a decision you posted that named this action');
  });

  it('still forbids sending', () => {
    expect(body).toContain('**Never send.**');
    expect(body).toContain('You may never send a proposed reply yourself');
  });
});

describe('thread-orchestrator skill: Portfolio create-then-handoff', () => {
  it('states owner-scoped notes and ledger writes with per-call elevation', () => {
    expect(body).toContain('Elevation is per call');
    expect(body).toContain('Manager notes and ledger writes are owner-scoped');
    expect(body).toContain("AND that Project's orchestrator is disabled");
  });

  it('describes the handoff after creating a thread in an enabled Project', () => {
    expect(body).toContain('## After creating a thread in a Project');
    expect(body).toContain('Put the goal contract in the `threads_create` prompt: outcome, done-when, constraints.');
    expect(body).toContain('matching `elevatedProjectId`');
    expect(body).toContain('seeds and owns its Manager notes v2');
    expect(body).toContain('Record the thread in the Portfolio ledger');
    expect(body).toContain('treat it as expected ownership');
  });

  it('keeps the Manager notes v2 preamble consistent with ownership', () => {
    expect(body).toContain("a Project orchestrator's own Project thread");
    expect(body).toContain('you pass its `elevatedProjectId`');
  });
});

describe('thread-orchestrator skill: one-click, new-only, short reports', () => {
  const oneClick = 'prepare it as one click (a staged reply with a recommendation, or one decision) before you report it. An unprepared item in a report is a failure.';
  const waitingRule = 'List an item as waiting only if a `threads_get` in this pass shows `proposedReply` or `pendingDecisions`. Otherwise it is not waiting, so leave it out. Never carry an item over from notes, memory or another orchestrator\'s summary.';

  it('(a) prepares every item as one click before reporting', () => {
    expect(body).toContain('Same pass, no prompt needed: whenever you learn from any source (event, ping, notify_portfolio, Rick\'s message) that something needs Rick,');
    expect(body).toContain(oneClick);
  });

  it('(b) reports only new or changed items and softens the nothing-needs-action rule', () => {
    expect(body).toContain('Report only items that are new or whose state changed since your last report.');
    expect(body).toContain('Omit anything answered, running unattended, or informational. Never re-list an unchanged item.');
    expect(body).toContain("end with one line: 'N still pending, see board.'");
    expect(body).toContain("When nothing is new, say 'Nothing new.' plus the 'N still pending, see board.' line if N is above 0.");
    expect(body).toContain('about a new or unverified item');
    expect(body).not.toContain('A heartbeat must list those threads');
    expect(body).not.toContain('**Needs you:**');
  });

  it('(c) lists waiting only when threads_get shows pending state, in Reporting and One pending item', () => {
    const occurrences = body.split(waitingRule).length - 1;
    expect(occurrences).toBe(2);
  });

  it('(d) states the report length budget', () => {
    expect(body).toContain("Heartbeat report: at most 8 lines, one line per item, at most 5 items, then 'plus N more'. Event ping report: at most 3 lines. No tables, no recaps, no thread history.");
  });

  it('(e) Portfolio verifies pings and never relays; Project pings must be one-click', () => {
    expect(body).toContain("Never relay a Project orchestrator's summary. For each `needs_you` ping, verify it with an elevated `threads_get`.");
    expect(body).toContain('use `threads_send_message` (elevated) to ask that Project orchestrator to stage a reply or post one decision. Show Rick the item only once it is confirmed one-click.');
    expect(body).toContain('The Portfolio still never stages or posts for Project threads itself.');
    expect(body).toContain('A `needs_you` ping must say the item is already staged or posted. If it is not, stage the reply or post the one decision first, then send the ping.');
  });
});
