import type { RunEvidenceManifest, RunInspection } from '@aura/observatory-api-client';
import { evidenceKindLabel, formatBytes, reasonWords } from './run-wording';
import type { InspectionStep } from './run-records';

/** Plain category names for a step row ("Generation", "Tool"). */
const CATEGORY_WORDS: Record<string, string> = {
  admission: 'Request',
  context: 'Context',
  retrieval: 'Search',
  prompt: 'Prompt',
  routing: 'Model choice',
  generation: 'Generation',
  thinking: 'Thinking',
  tool: 'Tool',
  policy: 'Tool rules',
  synthesis: 'Answer assembly',
  persistence: 'Saving',
  delivery: 'Delivery',
  worker: 'Background job',
  automation: 'Automation',
  schedule: 'Schedule',
  evaluation: 'Check',
};

export function stepCategoryWord(category: string): string {
  return CATEGORY_WORDS[category] ?? category.replaceAll('_', ' ');
}

/** "inside: the run" / "inside: Searched your files" / old lineage text when the parent is not loaded. */
export function stepLineageWord(step: Pick<InspectionStep, 'parentStepId' | 'parentSpanId'>, steps: ReadonlyArray<Pick<InspectionStep, 'stepId' | 'label'>>): string {
  if (step.parentStepId) {
    const parent = steps.find((candidate) => candidate.stepId === step.parentStepId);
    return parent ? `inside: ${parent.label}` : 'inside: a step that was not loaded';
  }
  if (step.parentSpanId) return 'inside: the run';
  return 'inside: the run';
}

/** "text · 1.2 KB" next to an evidence item's state (size only when something was kept). */
export function evidenceMetaLine(evidence: Pick<RunEvidenceManifest, 'captureState' | 'mediaClassification' | 'byteCount'>): string {
  const media = evidence.mediaClassification === 'document' ? 'file' : evidence.mediaClassification;
  const size = evidence.captureState === 'captured' || evidence.captureState === 'partial' ? ` · ${formatBytes(evidence.byteCount)}` : '';
  return `${media}${size}`;
}

/** Why an item can't be opened, in words ("Not kept: the capture rules leave it out."). */
export function captureStateDescription(evidence: Pick<RunEvidenceManifest, 'captureState' | 'reason'>): string {
  const reason = evidence.reason ? reasonWords([evidence.reason]) : null;
  switch (evidence.captureState) {
    case 'excluded': return `Not kept: ${reason ?? 'the capture rules leave this out'}.`;
    case 'partial': return `Partly kept: ${reason ?? 'only part of it was kept'}.`;
    case 'dropped': return `Lost before it was stored${reason ? `: ${reason}` : ''}.`;
    case 'deleted': return 'Deleted by you. Nothing can be loaded.';
    case 'captured': return 'Kept.';
    default: return `Not captured${reason ? `: ${reason}` : ''}.`;
  }
}

/** "Kept as a PDF, 471 KB. There is no preview for this type of file." */
export function notPreviewableText(evidence: Pick<RunEvidenceManifest, 'mediaType' | 'byteCount'>): string {
  return `Kept as ${fileKindWord(evidence.mediaType)}, ${formatBytes(evidence.byteCount)}. There is no preview for this type of file.`;
}

/** Tooltip with the exact type and bytes: "application/pdf · 482,113 bytes". */
export function exactSizeTitle(evidence: Pick<RunEvidenceManifest, 'mediaType' | 'byteCount'>): string {
  return `${evidence.mediaType} · ${evidence.byteCount.toLocaleString('en-US')} bytes`;
}

function fileKindWord(mediaType: string): string {
  if (/pdf/i.test(mediaType)) return 'a PDF';
  if (/^image\//i.test(mediaType)) return 'an image';
  if (/json/i.test(mediaType)) return 'structured data';
  if (/^text\//i.test(mediaType)) return 'text';
  return 'a file';
}

export function evidenceTitle(evidence: Pick<RunEvidenceManifest, 'kind'>): string {
  return evidenceKindLabel(evidence.kind);
}

/** Whether an item is something the store may fetch: captured, of an approved preview class. */
export function canDisclose(evidence: Pick<RunEvidenceManifest, 'captureState'>): boolean {
  return evidence.captureState === 'captured';
}

export type DeleteSummary = { readonly keptCount: number; readonly keptLabels: ReadonlyArray<string>; readonly sentence: string };

/** What the delete dialog says will be removed (OBS-P-16). */
export function deleteSummary(manifests: ReadonlyArray<Pick<RunEvidenceManifest, 'captureState' | 'kind'>>): DeleteSummary {
  const kept = manifests.filter((item) => item.captureState === 'captured' || item.captureState === 'partial');
  const labels = [...new Set(kept.map((item) => evidenceKindLabel(item.kind).toLowerCase()))];
  const count = kept.length;
  const list = labels.length > 1 ? `${labels.slice(0, -1).join(', ')} and ${labels.at(-1)}` : labels[0] ?? '';
  const sentence = count
    ? `Aura kept the exact text and files used in this run: ${list} (${count} kept ${count === 1 ? 'item' : 'items'}). Deleting removes them for good. You can't undo this.`
    : 'Aura has no kept text or files listed for this run. Deleting clears anything that is still stored. You can\'t undo this.';
  return { keptCount: count, keptLabels: labels, sentence };
}

/** "Showing 8 of 12 steps" */
export function showingLabel(shown: number, total: number, noun: string): string {
  return `Showing ${Math.min(shown, total)} of ${total} ${noun}`;
}

/** Inspection-level partial reasons (inspection + completeness). */
export function inspectionPartialReasons(inspection: Pick<RunInspection, 'partialReasons' | 'completeness'>): ReadonlyArray<string> {
  return [...new Set([...inspection.partialReasons, ...inspection.completeness.reasons])];
}
