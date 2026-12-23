import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { flattenReplay, type ReplayItem } from './replay.models';
import { ERROR_RUN_IDS, NORMAL_RUN_IDS, errorReplay, normalReplay, partialReplay } from './replay.fixtures';
import { ObsReplayStepRowComponent } from './replay-step-row.component';
import {
  chatWhenTile, replayGapSentence, replayGapSentences, stepDetailLabel, stepFacts, tokensSplitLabel, turnFacts,
} from './replay-wording';

function render(item: ReplayItem, current = false) {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  const fixture = TestBed.createComponent(ObsReplayStepRowComponent);
  fixture.componentRef.setInput('item', item);
  fixture.componentRef.setInput('current', current);
  fixture.detectChanges();
  return { fixture, root: fixture.nativeElement as HTMLElement };
}

describe('replay wording', () => {
  it('states turn and step facts without inventing missing values', () => {
    const [turnOne] = normalReplay().runs;
    const facts = turnFacts(turnOne, 'USD', Date.parse('2026-11-26T12:00:00.000Z'));
    expect(facts).toContain('2.18 s');
    expect(facts).toContain('llama3.1:8b');
    expect(facts).toContain('1,240 tokens');
    expect(facts.some((fact) => fact.includes('$'))).toBe(true);
    expect(stepFacts(turnOne.steps[1])).toEqual(['+20 ms', 'took 2.10 s', 'llama3.1:8b', '840 in', '400 out']);
    expect(tokensSplitLabel(6696, 1284)).toBe('6,696 in · 1,284 out');
    expect(tokensSplitLabel(null, 52)).toBe('52 out');
    expect(tokensSplitLabel(null, null)).toBeNull();
    const unknown = { ...partialReplay().runs[2] };
    expect(turnFacts(unknown, 'USD')).toEqual([]);
  });

  it('names each step from a closed table of Core parts, with a fallback per category', () => {
    const step = (componentId: string, operation: string, category: string, outcome = 'succeeded') =>
      stepDetailLabel({ componentId, operation, category, outcome } as Parameters<typeof stepDetailLabel>[0]);
    expect(step('aura.runtime.model_routing', 'model.route', 'model_call')).toBe('Picked a model');
    expect(step('aura.runtime.prompt_compilation', 'prompt.compile', 'model_call')).toBe('Built the prompt');
    expect(step('aura.runtime.model_inference', 'model.infer', 'model_call')).toBe('Wrote the answer');
    expect(step('aura.runtime.model_inference', 'title_inference_duration_ms', 'model_call')).toBe('Wrote the chat title');
    expect(step('aura.runtime.structured_inference', 'structured.inference', 'model_call')).toBe('Decided what to do');
    expect(step('aura.runtime.embedding_gateway', 'embedding.generate', 'model_call')).toBe('Searched your notes');
    expect(step('aura.runtime.tool_selection', 'tool.select', 'tool_call')).toBe('Picked a tool');
    expect(step('aura.runtime.tool_execution@1', 'tool.execute', 'tool_call')).toBe('Ran the tool');
    expect(step('aura.runtime.policy_evaluation', 'tool.policy.evaluate', 'policy')).toBe('Passed');
    expect(step('aura.runtime.policy_evaluation', 'tool_policy_decision', 'policy', 'failed')).toBe("Didn't pass");
    expect(step('aura.governance.approval_workflow', 'approval.resume', 'approval')).toBe('Waited for you, then went ahead');
    expect(step('aura.runtime.stream_delivery', 'stream_delivery_duration_ms', 'delivery')).toBe('Streamed to the chat');
    expect(step('aura.interaction.conversation_persistence', 'conversation.persist', 'message')).toBe('Size only, no text');
    expect(step('aura.execution', 'run_started', 'run')).toBe('Run started');
    expect(step('aura.somewhere.else', 'thing.do', 'other')).toBeNull();
  });

  it('builds the When tile from the first and last record', () => {
    const tile = chatWhenTile('2026-11-26T10:38:00.000Z', '2026-11-26T10:51:00.000Z');
    expect(tile?.time).toMatch(/^\d\d:\d\d – \d\d:\d\d$/);
    expect(tile?.date).toMatch(/^[A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2}$/);
    expect(chatWhenTile(null, null)).toBeNull();
  });

  it('turns gaps into honest sentences, each once', () => {
    const replay = partialReplay();
    const sentences = replayGapSentences([...replay.gaps, ...replay.runs.flatMap((run) => run.gaps)]);
    expect(sentences).toHaveLength(5);
    expect(replayGapSentences([...replay.gaps, ...replay.gaps])).toHaveLength(2);
    expect(sentences).toContain(replayGapSentence('missing_lifecycle'));
    expect(replayGapSentence('steps_truncated')).toContain('the first 200 are shown');
  });
});

describe('ObsReplayStepRowComponent', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => TestBed.resetTestingModule());

  it('shows a step with its plain label, timing, model and tokens and links to the run steps', () => {
    const item = flattenReplay(normalReplay().runs).find((row) => row.kind === 'step' && row.category === 'model_call') as ReplayItem;
    const { root } = render(item);
    expect(root.querySelector('.name')?.textContent).toContain('Model call');
    expect(root.querySelector('.detail')?.textContent).toContain('Wrote the answer');
    expect(root.querySelector('.facts')?.textContent).toContain('took 2.10 s');
    expect(root.querySelector('.facts')?.textContent?.replace(/\s+/g, ' ')).toContain('840 in · 400 out');
    const links = [...root.querySelectorAll('a')].map((link) => link.getAttribute('href'));
    expect(links).toEqual([`/problems/${NORMAL_RUN_IDS[0]}/steps`]);
    expect(root.querySelector('.row')?.classList.contains('error')).toBe(false);
    expect(root.querySelector('.now')).toBeNull();
  });

  it('marks the current step with "Now"', () => {
    const item = flattenReplay(normalReplay().runs)[1];
    const { root } = render(item, true);
    expect(root.querySelector('.now')?.textContent).toBe('Now');
    expect(root.querySelector('.detail')?.textContent).toContain('Size only, no text');
  });

  it('highlights a failed step with its catalogue error and a link to the logs', () => {
    const item = flattenReplay(errorReplay().runs).find((row) => row.kind === 'step' && row.isError) as ReplayItem;
    const { root } = render(item);
    expect(root.querySelector('.row')?.classList.contains('error')).toBe(true);
    expect(root.querySelector('.name')?.textContent).toContain('failed');
    expect(root.querySelector('.error-text')?.textContent).toContain('The step took longer than its time limit.');
    const links = [...root.querySelectorAll('a')].map((link) => link.getAttribute('href'));
    expect(links).toEqual([`/problems/${ERROR_RUN_IDS[1]}/steps`, `/problems/${ERROR_RUN_IDS[1]}/details`]);
  });

  it('emits its index when the step name is clicked', () => {
    const item = flattenReplay(normalReplay().runs)[2];
    const { fixture, root } = render(item);
    const picked: number[] = [];
    fixture.componentInstance.selectRow.subscribe((index) => picked.push(index));
    (root.querySelector('button.name') as HTMLButtonElement).click();
    expect(picked).toEqual([2]);
  });

  it('says plainly when steps were not recorded', () => {
    const item = flattenReplay(partialReplay().runs).find((row) => row.kind === 'gap') as ReplayItem;
    const { root } = render(item);
    expect(root.textContent).toContain("Some steps weren't recorded");
    expect(root.textContent).toContain(replayGapSentence('missing_parent'));
    expect(root.querySelector('a')).toBeNull();
  });
});
