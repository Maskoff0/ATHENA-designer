import EventEmitter from "node:events";

/** Typed events emitted by the platform. */
export type PlatformEvent =
  | { type: "tryon.created"; tryOnId: string; userId: string; status: "queued" }
  | { type: "tryon.updated"; tryOnId: string; userId: string; status: string }
  | { type: "tryon.completed"; tryOnId: string; userId: string; status: "success" | "failed"; resultKey?: string; thumbKey?: string }
  | { type: "credits.changed"; userId: string; balance: number };

type EventHandler<E extends PlatformEvent> = (event: E) => void;

/** In-process event bus. Used by the worker to notify the API/SSE layer of status changes. */
export class EventBus {
  private emitter = new EventEmitter();
  private allHandlers: Array<(event: PlatformEvent) => void> = [];

  /** Subscribe to events of a specific type. Returns an unsubscribe function. */
  on<T extends PlatformEvent["type"]>(
    type: T,
    handler: EventHandler<Extract<PlatformEvent, { type: T }>>
  ): () => void {
    const wrapped = ((event: PlatformEvent) => {
      if (event.type === type) {
        handler(event as Extract<PlatformEvent, { type: T }>);
      }
    }) as (event: PlatformEvent) => void;
    this.emitter.on(type, wrapped as any);
    return () => {
      this.emitter.off(type, wrapped as any);
    };
  }

  /** Subscribe to ALL events. Returns an unsubscribe function. */
  onAll(handler: (event: PlatformEvent) => void): () => void {
    this.allHandlers.push(handler);
    return () => {
      const idx = this.allHandlers.indexOf(handler);
      if (idx >= 0) this.allHandlers.splice(idx, 1);
    };
  }

  /** Emit an event to all subscribers. */
  emit<E extends PlatformEvent>(event: E) {
    this.emitter.emit(event.type, event);
    const handlers = [...this.allHandlers];
    for (const h of handlers) {
      h(event);
    }
  }

  /** Get a readable stream of events filtered by userId (for SSE). */
  subscribe(userId?: string): AsyncGenerator<PlatformEvent> {
    const queue: PlatformEvent[] = [];
    let resolveQueue: (() => void) | null = null;
    const unsubscribe = this.onAll((event) => {
      if (!userId || event.userId === userId) {
        queue.push(event);
        if (resolveQueue) {
          resolveQueue();
          resolveQueue = null;
        }
      }
    });

    return (async function* () {
      while (true) {
        if (queue.length > 0) {
          yield queue.shift()!;
        } else {
          await new Promise<void>((resolve) => {
            resolveQueue = resolve;
          });
        }
      }
    })();
  }

  /** Cleanup. */
  close() {
    this.emitter.removeAllListeners();
    this.allHandlers = [];
  }
}

export const eventBus = new EventBus();
