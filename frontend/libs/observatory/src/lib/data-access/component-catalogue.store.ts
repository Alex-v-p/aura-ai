import { signal } from '@angular/core';
import type { ComponentHealth } from '@aura/observatory-api-client';
import { blankInput, ObservatorySessionRequiredError } from '../observatory-gateway';
import { ComponentDetailRequestGate, hasSessionRequiredRejection, parseComponentDefinition, parseComponentDependencyTopology, RequestGenerationGate, type ComponentCatalogueSelection } from '../observatory-models';
import { SESSION_REQUIRED_MESSAGE, type ObservatoryStoreContext } from './store-context';

/** Names of the component detail parts that failed or did not parse, in request order. */
export function failedComponentParts(results: ReadonlyArray<PromiseSettledResult<unknown>>, definitionParsed: boolean, topologyParsed: boolean): string[] {
  return results.flatMap((result, index) => result.status === 'rejected' || !(index === 0 ? definitionParsed : topologyParsed) ? [index === 0 ? 'definition' : 'dependencies'] : []);
}

/** Per-component health (cached per session) and the selected component's definition and dependencies. */
export class ComponentCatalogueStore {
  readonly componentHealthById = signal<Record<string, ComponentHealth>>({});
  readonly componentHealthErrors = signal<Record<string, string>>({});
  readonly componentHealthLoading = signal<Record<string, boolean>>({});
  readonly selectedComponent = signal<ComponentCatalogueSelection | null>(null);
  private readonly healthRequests = new RequestGenerationGate();
  private readonly detailRequests = new ComponentDetailRequestGate();

  constructor(private readonly ctx: ObservatoryStoreContext) {}

  isComponentHealthLoading(componentId: string): boolean { return this.componentHealthLoading()[componentId] === true; }

  /** Cached: a loaded or failed component is not requested again until the session or data resets. */
  async componentHealth(componentId: string): Promise<ComponentHealth | null> {
    const { gateway, session } = this.ctx;
    const existing = this.componentHealthById()[componentId];
    if (existing || this.componentHealthErrors()[componentId]) return existing ?? null;
    const requestToken = this.healthRequests.begin(componentId);
    if (!requestToken) return null;
    const generation = session.generation;
    this.componentHealthLoading.update((value) => ({ ...value, [componentId]: true }));
    try {
      const health = await gateway.execute('getComponentHealth', { ...blankInput('getComponentHealth'), path: { component_id: componentId }, query: {} });
      if (generation !== session.generation || session.sessionRequired() || !this.healthRequests.isCurrent(requestToken)) return null;
      this.componentHealthById.update((value) => ({ ...value, [componentId]: health }));
      return health;
    } catch (error) {
      if (error instanceof ObservatorySessionRequiredError) this.ctx.signOut(SESSION_REQUIRED_MESSAGE);
      else if (generation === session.generation && !session.sessionRequired() && this.healthRequests.isCurrent(requestToken)) this.componentHealthErrors.update((value) => ({ ...value, [componentId]: error instanceof Error ? error.message : 'Component health is unavailable.' }));
      return null;
    } finally {
      const wasCurrent = this.healthRequests.isCurrent(requestToken);
      this.healthRequests.finish(requestToken);
      if (wasCurrent) this.componentHealthLoading.update((value) => { const next = { ...value }; delete next[componentId]; return next; });
    }
  }

  async openComponent(componentId: string, componentVersion: string): Promise<void> {
    const { gateway, session } = this.ctx;
    const request = this.detailRequests.begin(componentId, componentVersion);
    const previous = this.selectedComponent();
    const canPreserve = previous?.componentId === componentId && previous.componentVersion === componentVersion;
    const selection: ComponentCatalogueSelection = { componentId, componentVersion, definition: canPreserve ? previous.definition : null, topology: canPreserve ? previous.topology : null, state: canPreserve ? 'partial' : 'loading', error: canPreserve ? 'Refreshing component details…' : null };
    this.selectedComponent.set(selection);
    const generation = session.generation;
    try {
      await gateway.ensureSession();
      const results = await Promise.allSettled([
        gateway.execute('getComponentDefinition', { ...blankInput('getComponentDefinition'), path: { component_id: componentId, component_version: componentVersion }, query: {} }),
        gateway.execute('getComponentDependencies', { ...blankInput('getComponentDependencies'), path: { component_id: componentId, component_version: componentVersion }, query: { depth: 2, max_nodes: 100 } }),
      ]);
      if (generation !== session.generation || session.sessionRequired() || !this.detailRequests.isCurrent(request)) return;
      if (hasSessionRequiredRejection(results, (reason) => reason instanceof ObservatorySessionRequiredError)) throw new ObservatorySessionRequiredError();
      const parsedDefinition = results[0].status === 'fulfilled' ? parseComponentDefinition(results[0].value) : null;
      const parsedTopology = results[1].status === 'fulfilled' ? parseComponentDependencyTopology(results[1].value) : null;
      const definition = parsedDefinition ?? (canPreserve ? previous.definition : null);
      const topology = parsedTopology ?? (canPreserve ? previous.topology : null);
      const failed = failedComponentParts(results, parsedDefinition !== null, parsedTopology !== null);
      this.selectedComponent.set({ ...selection, definition, topology, state: failed.length === 2 ? 'error' : failed.length ? 'partial' : 'ready', error: failed.length ? `Some component details are unavailable: ${failed.join(', ')}.` : null });
    } catch (error) {
      if (!this.detailRequests.isCurrent(request)) return;
      if (error instanceof ObservatorySessionRequiredError) { this.ctx.signOut(SESSION_REQUIRED_MESSAGE); return; }
      if (generation !== session.generation || session.sessionRequired() || !this.detailRequests.isCurrent(request)) return;
      this.selectedComponent.set({ ...selection, state: 'error', error: error instanceof Error ? error.message : 'Component details are unavailable.' });
    }
  }

  closeComponent(): void { this.detailRequests.invalidate(); this.selectedComponent.set(null); }

  /** Session ended or retention deleted data: forget every cached component. */
  clear(): void {
    this.componentHealthById.set({});
    this.componentHealthErrors.set({});
    this.componentHealthLoading.set({});
    this.healthRequests.invalidate();
    this.detailRequests.invalidate();
    this.selectedComponent.set(null);
  }
}
