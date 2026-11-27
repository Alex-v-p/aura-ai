/** In-memory request gates that deduplicate and invalidate async panel requests. */

export type RequestToken = { readonly key: string; readonly generation: number };
/** Small in-memory gate for deduplicating and invalidating async panel requests. */
export class RequestGenerationGate {
  private generation = 0;
  private readonly active = new Map<string, number>();
  begin(key: string): RequestToken | null {
    if (this.active.has(key)) return null;
    const token = { key, generation: this.generation } as const;
    this.active.set(key, token.generation);
    return token;
  }
  invalidate(): void { this.generation += 1; this.active.clear(); }
  has(key: string): boolean { return this.active.has(key); }
  isCurrent(token: RequestToken): boolean { return token.generation === this.generation && this.active.get(token.key) === token.generation; }
  finish(token: RequestToken): void { if (this.active.get(token.key) === token.generation) this.active.delete(token.key); }
}
export type ComponentDetailRequestToken = { readonly componentId: string; readonly componentVersion: string; readonly generation: number };
/** Only the latest selected component detail request may publish or focus. */
export class ComponentDetailRequestGate {
  private generation = 0;
  private current: ComponentDetailRequestToken | null = null;
  begin(componentId: string, componentVersion: string): ComponentDetailRequestToken {
    const token = { componentId, componentVersion, generation: ++this.generation };
    this.current = token;
    return token;
  }
  invalidate(): void { this.generation += 1; this.current = null; }
  isCurrent(token: ComponentDetailRequestToken): boolean { return this.current?.generation === token.generation && this.current.componentId === token.componentId && this.current.componentVersion === token.componentVersion; }
}
