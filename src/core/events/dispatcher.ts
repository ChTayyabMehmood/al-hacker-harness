import type { RuntimeEvent, RuntimeEventKind, RuntimeEventPayloads } from "./types.ts";

export type RuntimeEventListener = (event: RuntimeEvent) => void;

export class RuntimeEventDispatcher {
  private sequence = 0;
  private readonly listeners = new Set<RuntimeEventListener>();
  private readonly history: RuntimeEvent[] = [];
  private readonly maxHistory: number;

  constructor(options?: { maxHistory?: number }) {
    this.maxHistory = options?.maxHistory ?? 5000;
  }

  subscribe(listener: RuntimeEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit<K extends RuntimeEventKind>(
    kind: K,
    sessionId: string,
    payload: RuntimeEventPayloads[K],
    runId?: string,
  ): RuntimeEvent<K> {
    this.sequence += 1;
    const event: RuntimeEvent<K> = {
      version: 1,
      sequence: this.sequence,
      sessionId,
      runId,
      timestamp: new Date().toISOString(),
      kind,
      payload,
    };
    this.history.push(event);
    if (this.history.length > this.maxHistory) {
      this.history.shift();
    }
    for (const listener of this.listeners) {
      listener(event);
    }
    return event;
  }

  getHistory(options?: { sessionId?: string; afterSequence?: number }): RuntimeEvent[] {
    return this.history.filter((ev) => {
      if (options?.sessionId && ev.sessionId !== options.sessionId) return false;
      if (options?.afterSequence !== undefined && ev.sequence <= options.afterSequence)
        return false;
      return true;
    });
  }

  getLatestSequence(): number {
    return this.sequence;
  }
}
