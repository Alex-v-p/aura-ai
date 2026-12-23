import type { ActiveResearchDetail, ResearchCitation } from '@aura/aura-api-client';
import type { CitationSource } from '@aura/aura/interaction/conversations';
import { safeResearchUrl, type ReportFinding } from './research-view';

/** The citations panel key for a research source ("web:<sourceId>"). */
export function researchCitationKey(sourceId: string): string { return `web:${sourceId}`; }

/**
 * The report's sources as the citations panel lists them: one per citation in report order,
 * numbered from 1 like the `[n]` markers. `claim` is the first key finding that cites the
 * source, so the panel can highlight the supporting part of the page. Only safe links survive.
 */
export function researchCitationSources(detail: ActiveResearchDetail, findings: ReadonlyArray<ReportFinding>): CitationSource[] {
  // The contract types report citations as web citations; a deleted source is handled anyway.
  const citations: ReadonlyArray<ResearchCitation> = detail.citations;
  return citations.map((citation, index) => {
    const key = researchCitationKey(citation.sourceId);
    const number = index + 1;
    if (citation.kind !== 'web') return { key, number, title: 'Source no longer available', ref: { kind: 'gone' } };
    const claim = findings.find((finding) => finding.sourceIds.includes(citation.sourceId))?.text ?? null;
    return {
      key, number, title: citation.label, claim, retrievedAt: citation.retrievedAt,
      ref: { kind: 'web', sourceId: citation.sourceId, url: safeResearchUrl(citation.url), researchId: detail.id, taskId: detail.taskRef.taskId },
    };
  });
}
