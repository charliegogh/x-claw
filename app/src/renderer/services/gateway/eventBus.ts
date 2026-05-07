type Handler<T> = (payload: T) => void;

export class EventBus {
  private handlers = new Map<string, Set<Handler<any>>>();

  on<T = unknown>(event: string, handler: Handler<T>): () => void {
    const set = this.handlers.get(event) ?? new Set<Handler<any>>();
    set.add(handler as Handler<any>);
    this.handlers.set(event, set);
    return () => {
      const current = this.handlers.get(event);
      if (!current) return;
      current.delete(handler as Handler<any>);
      if (current.size === 0) {
        this.handlers.delete(event);
      }
    };
  }

  emit<T = unknown>(event: string, payload: T): void {
    const set = this.handlers.get(event);
    if (!set || set.size === 0) return;
    // Copy to avoid issues if handlers unsubscribe during emit.
    [...set].forEach((h) => {
      try {
        h(payload);
      } catch (error) {
        console.error('[EventBus] handler threw:', error);
      }
    });
  }
}

export const eventBus = new EventBus();

