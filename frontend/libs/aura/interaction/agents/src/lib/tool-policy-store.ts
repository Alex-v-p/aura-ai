import { Injectable, inject, signal } from '@angular/core';
import type { AgentToolPolicy, ToolDescriptorSummary, ToolGrant } from '@aura/aura-api-client';
import { AuraToolPolicyApi } from './tool-policy-api';
import { TOOL_POLICY_API, toolPolicyAuthorizationStatus, toolPolicyRecoveryNotice, type ToolPolicyApi } from './tool-policy-models';

type SessionAuthorizationStatus = 401 | 403;

@Injectable({ providedIn: 'root' })
export class ToolPolicyStore {
  private readonly api: ToolPolicyApi = inject(TOOL_POLICY_API, { optional: true }) ?? inject(AuraToolPolicyApi);
  readonly catalog = signal<ReadonlyArray<ToolDescriptorSummary>>([]);
  readonly policies = signal<ReadonlyArray<AgentToolPolicy>>([]);
  /** The assistant whose policies are in `policies` (the store is shared across assistant pages). */
  readonly policiesAgentId = signal<string | null>(null);
  readonly attachedPolicyRevisionId = signal<string | null>(null);
  readonly agentVersion = signal(0);
  readonly loading = signal(false);
  /** Set when the last full load failed (not for 401/403, see `authStatus`). */
  readonly loadError = signal<string | null>(null);
  readonly catalogLoading = signal(false);
  readonly catalogError = signal<string | null>(null);
  readonly saving = signal(false);
  /** Set when the last save failed; the page keeps the person's choices. */
  readonly saveError = signal<string | null>(null);
  /** 401/403 seen by this store after its own session reset; cleared by the next load or reset. */
  readonly authStatus = signal<SessionAuthorizationStatus | null>(null);
  readonly notice = signal<string | null>(null);
  readonly resetEpoch = signal(0);
  private requestGeneration = 0;
  private loadRequestGeneration = 0;
  private quietRequestGeneration = 0;
  private sessionResetHandler: ((status?: SessionAuthorizationStatus) => void) | null = null;

  /** Load the catalog and the assistant's policy versions. `quiet` keeps `loading`/`loadError` untouched (refresh after a save). */
  async load(agentProfileId: string, options: { readonly quiet?: boolean } = {}): Promise<boolean> {
    // A quiet refresh never cancels a full load (possibly for another assistant): it is skipped
    // while one is running, dropped if a full load or a newer quiet refresh starts, and only
    // applied while the store still holds this assistant.
    if (options.quiet && this.loading()) return false;
    const sessionGeneration = this.requestGeneration;
    const generation = options.quiet ? this.loadRequestGeneration : ++this.loadRequestGeneration;
    const quietGeneration = options.quiet ? ++this.quietRequestGeneration : this.quietRequestGeneration;
    const current = (): boolean => sessionGeneration === this.requestGeneration && generation === this.loadRequestGeneration
      && (!options.quiet || (quietGeneration === this.quietRequestGeneration && this.policiesAgentId() === agentProfileId));
    if (!options.quiet) { this.loading.set(true); this.loadError.set(null); this.notice.set(null); this.authStatus.set(null); }
    try {
      const [catalog, policies] = await Promise.all([this.api.listCatalog(), this.api.listPolicies(agentProfileId)]);
      if (!current()) return false;
      this.catalog.set(catalog.items);
      this.policies.set(policies.items);
      this.policiesAgentId.set(agentProfileId);
      this.attachedPolicyRevisionId.set(policies.attachedPolicyRevisionId || null);
      this.agentVersion.set(policies.agentVersion);
      this.loadError.set(null);
      return true;
    } catch (error: unknown) {
      if (current()) {
        if (!options.quiet) {
          const notice = message(error, 'We could not load this agent tool policy.');
          this.notice.set(notice);
          if (toolPolicyAuthorizationStatus(error) === null) this.loadError.set(notice);
        }
        this.handleAuthFailure(error);
      }
      return false;
    } finally { if (current() && !options.quiet) this.loading.set(false); }
  }

  /** Load the bounded registry without inventing a profile policy request. */
  async loadCatalog(): Promise<void> {
    const sessionGeneration = this.requestGeneration;
    this.catalogError.set(null);
    this.catalogLoading.set(true);
    try {
      const catalog = await this.api.listCatalog();
      if (sessionGeneration !== this.requestGeneration) return;
      this.catalog.set(catalog.items);
    } catch (error: unknown) {
      if (sessionGeneration === this.requestGeneration) {
        const notice = message(error, 'We could not load available capabilities.');
        this.catalogError.set(notice);
        this.notice.set(notice);
        this.handleAuthFailure(error);
      }
    } finally {
      if (sessionGeneration === this.requestGeneration) this.catalogLoading.set(false);
    }
  }

  /**
   * Create a new policy version and attach it with the current version checks. On failure the
   * store refreshes its data quietly (so a retry uses the latest versions) and sets `saveError`;
   * callers keep the person's choices.
   */
  async createAndAttach(agentProfileId: string, grants: ReadonlyArray<ToolGrant>): Promise<boolean> {
    const sessionGeneration = this.requestGeneration;
    this.saving.set(true);
    this.saveError.set(null);
    this.notice.set(null);
    try {
      const policy = await this.api.createPolicy(agentProfileId, grants, this.latestRevision());
      if (sessionGeneration !== this.requestGeneration) return false;
      await this.api.attachPolicy(agentProfileId, policy.id, this.agentVersion());
      if (sessionGeneration !== this.requestGeneration) return false;
      await this.load(agentProfileId, { quiet: true });
      return true;
    } catch (error: unknown) {
      if (sessionGeneration === this.requestGeneration) {
        const notice = message(error, 'We could not attach that tool policy. Refresh and try again.');
        if (toolPolicyAuthorizationStatus(error) !== null) { this.handleAuthFailure(error); return false; }
        // Only report it while this assistant is still the one on screen.
        if (this.policiesAgentId() === agentProfileId) { this.saveError.set(notice); this.notice.set(notice); }
        await this.load(agentProfileId, { quiet: true });
      }
      return false;
    } finally { if (sessionGeneration === this.requestGeneration) this.saving.set(false); }
  }

  clearNotice(): void { this.notice.set(null); this.saveError.set(null); }
  registerSessionResetHandler(handler: ((status?: SessionAuthorizationStatus) => void) | null): void { this.sessionResetHandler = handler; }
  resetSessionState(): void {
    ++this.requestGeneration;
    this.api.clearSession?.();
    this.catalog.set([]);
    this.catalogError.set(null);
    this.policies.set([]);
    this.policiesAgentId.set(null);
    this.attachedPolicyRevisionId.set(null);
    this.agentVersion.set(0);
    this.loading.set(false);
    this.loadError.set(null);
    this.catalogLoading.set(false);
    this.saving.set(false);
    this.saveError.set(null);
    this.authStatus.set(null);
    this.notice.set(null);
    this.resetEpoch.update((value) => value + 1);
  }

  private latestRevision(): number {
    return this.policies().reduce((max, policy) => Math.max(max, policy.revision), 0);
  }

  private handleAuthFailure(error: unknown): void {
    const status = toolPolicyAuthorizationStatus(error);
    if (status === null) return;
    this.resetSessionState();
    this.sessionResetHandler?.(status);
    this.notice.set(toolPolicyRecoveryNotice(status));
    this.authStatus.set(status);
  }
}

function message(error: unknown, fallback: string): string { return error instanceof Error ? error.message : fallback; }
