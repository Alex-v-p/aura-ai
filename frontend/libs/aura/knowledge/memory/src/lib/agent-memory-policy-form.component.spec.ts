import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentMemoryPolicyFormComponent } from './agent-memory-policy-form.component';
import { formFromPolicy, validateMemoryPolicyForm, type MemoryPolicyForm } from './agent-memory-policy-levels';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

function render(form: MemoryPolicyForm = formFromPolicy(null), inputs: Record<string, unknown> = {}) {
  TestBed.configureTestingModule({});
  const fixture = TestBed.createComponent(AgentMemoryPolicyFormComponent);
  document.body.appendChild(fixture.nativeElement);
  let current = form;
  const setForm = (next: MemoryPolicyForm) => {
    current = next;
    fixture.componentRef.setInput('form', next);
    fixture.componentRef.setInput('errors', validateMemoryPolicyForm(next));
  };
  setForm(form);
  fixture.componentRef.setInput('agentName', 'Home helper');
  for (const [key, value] of Object.entries(inputs)) fixture.componentRef.setInput(key, value);
  fixture.componentInstance.patch.subscribe((change) => { setForm({ ...current, ...change }); });
  fixture.detectChanges();
  return { fixture, el: fixture.nativeElement as HTMLElement, value: () => current };
}

const select = (el: HTMLElement, id: string) => el.querySelector<HTMLSelectElement>(`#${id}`) as HTMLSelectElement;
function choose(control: HTMLSelectElement, value: string): void { control.value = value; control.dispatchEvent(new Event('change')); }

describe('AgentMemoryPolicyFormComponent', () => {
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('switches Remember things and the three read and share switches', () => {
    const { el, fixture, value } = render();
    expect(el.textContent).toContain("Only uses what's in the chat.");
    const automatic = el.querySelector<HTMLInputElement>('aura-segmented input[value="automatic"]');
    automatic?.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(value().recallMode).toBe('automatic');
    expect(el.textContent).toContain('Brings up saved memories on its own when they clearly help.');
    el.querySelector<HTMLButtonElement>('aura-switch button[aria-labelledby="amp-promote"]')?.click();
    el.querySelector<HTMLButtonElement>('aura-switch button[aria-labelledby="amp-own"]')?.click();
    expect(value()).toMatchObject({ sharedUserPromotion: true, currentAgentRead: false, sharedUserRead: true });
    expect(el.querySelector('#amp-own')?.textContent).toBe('Read its own memories');
  });

  it('maps the word levels to numbers and shows them under Exact values', () => {
    const { el, fixture, value } = render();
    expect(select(el, 'amp-match').value).toBe('balanced');
    expect(select(el, 'amp-fallback-match').value).toBe('loose');
    expect(select(el, 'amp-room').value).toBe('small');
    expect(Array.from(select(el, 'amp-room').options).map((option) => option.text)).toEqual(['Small (5%, recommended)', 'Medium (10%)', 'Large (15%)', 'Largest (20%)']);
    choose(select(el, 'amp-match'), 'strict');
    choose(select(el, 'amp-room'), 'large');
    fixture.detectChanges();
    expect(value()).toMatchObject({ recallThreshold: '0.85', budgetFraction: '0.15' });
    expect(el.querySelector<HTMLInputElement>('#amp-exact-recall')?.value).toBe('0.85');
    expect(el.querySelector<HTMLInputElement>('#amp-exact-budget')?.value).toBe('0.15');
  });

  it('shows Custom for an exact value between levels', () => {
    const { el, fixture } = render();
    const exact = el.querySelector<HTMLInputElement>('#amp-exact-fallback');
    if (!exact) throw new Error('missing input');
    exact.value = '0.6';
    exact.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(select(el, 'amp-fallback-match').value).toBe('custom');
    expect(select(el, 'amp-fallback-match').selectedOptions[0]?.text).toBe('Custom (0.6)');
  });

  it('shows range errors inline and opens the disclosures that hold them when revealed', () => {
    const { el, fixture } = render({ ...formFromPolicy(null), maxMemories: '12', budgetFraction: '0.5' });
    const details = Array.from(el.querySelectorAll('details'));
    expect(details.map((item) => item.open)).toEqual([false, false]);
    fixture.componentRef.setInput('reveal', 1);
    fixture.detectChanges();
    expect(details.map((item) => item.open)).toEqual([true, true]);
    expect(el.querySelector('#amp-max-error')?.textContent).toContain('Between 1 and 8.');
    expect(el.querySelector('#amp-max')?.getAttribute('aria-invalid')).toBe('true');
    expect(el.querySelector('#amp-exact-budget-error')?.textContent).toContain('Above 0, up to 0.2.');
  });

  it('disables every control while loading', () => {
    const { el } = render(formFromPolicy(null), { disabled: true });
    expect(el.querySelector('fieldset')?.disabled).toBe(true);
    expect(el.querySelector<HTMLButtonElement>('aura-switch button')?.disabled).toBe(true);
  });
});
