import { describe, expect, it } from 'vitest';
import { formatRunWhen, humanizeInputName, runPartsSentence, runStatusWord, stepStatusWord } from './workflow-run-words';
import { step } from './workflow-run-fixtures.testing';

describe('workflow run words', () => {
  it('maps every run status to a plain word and tone', () => {
    expect(runStatusWord({ status: 'queued', terminalOutcome: null })).toEqual({ label: 'Starting', tone: 'info' });
    expect(runStatusWord({ status: 'running', terminalOutcome: null }).label).toBe('Working');
    expect(runStatusWord({ status: 'waiting_for_approval', terminalOutcome: null })).toEqual({ label: 'Needs you', tone: 'warning' });
    expect(runStatusWord({ status: 'cancel_requested', terminalOutcome: null }).label).toBe('Cancelling…');
    expect(runStatusWord({ status: 'terminal', terminalOutcome: 'completed' })).toEqual({ label: 'Done', tone: 'success' });
    expect(runStatusWord({ status: 'terminal', terminalOutcome: 'canceled' }).label).toBe('Cancelled');
    expect(runStatusWord({ status: 'terminal', terminalOutcome: 'failed' })).toEqual({ label: 'Failed', tone: 'danger' });
    expect(runStatusWord({ status: 'terminal', terminalOutcome: 'failed' }, [step(2, 'owner_approval', 'expired')]).label).toBe('Expired');
    expect(runStatusWord({ status: 'terminal', terminalOutcome: 'failed' }, [step(2, 'owner_approval', 'rejected')]).label).toBe('Declined');
    expect(runStatusWord({ status: 'resolution_required', terminalOutcome: null }, [step(1, 'agent_run', 'resolution_required')]).label).toBe('Not sure it finished');
  });

  it("says later steps didn't run once the run stopped", () => {
    expect(stepStatusWord(step(3, 'wait_until', 'pending'), { status: 'terminal', terminalOutcome: 'failed' }).label).toBe("Didn't run");
    expect(stepStatusWord(step(3, 'wait_until', 'pending'), { status: 'cancel_requested', terminalOutcome: null }).label).toBe("Won't run");
    expect(stepStatusWord(step(1, 'agent_run', 'running'), { status: 'cancel_requested', terminalOutcome: null }).label).toBe('Stopping…');
  });

  it('formats dates the way the boards do', () => {
    const now = new Date(2026, 10, 26, 18, 0);
    expect(formatRunWhen(new Date(2026, 10, 26, 16, 2).toISOString(), now)).toBe('Today, 16:02');
    expect(formatRunWhen(new Date(2026, 10, 20, 16, 0).toISOString(), now)).toBe('Fri 20 Nov, 16:00');
    expect(formatRunWhen(new Date(2025, 10, 21, 16, 0).toISOString(), now)).toBe('Fri 21 Nov 2025, 16:00');
  });

  it('turns identifier names and parts into words', () => {
    expect(humanizeInputName('notes_for_week')).toBe('Notes for week');
    expect(runPartsSentence(['terminal_instance_result', 'terminal_instance_history'])).toBe('results, step details');
  });
});
