import type { Notification } from './notifications.js';

/**
 * Mapa de eventos del bus. Extensible por module augmentation:
 *
 *   declare module '@konnectere/contracts' {
 *     interface KonnectereEvents { 'crm:contact.created': { id: string } }
 *   }
 */
export interface KonnectereEvents {
  'session:expired': undefined;
  'session:changed': { authenticated: boolean };
  navigate: { to: string };
  'notifications:unread-count': { count: number };
  'notifications:received': Notification;
}

export type EventHandler<K extends keyof KonnectereEvents> = (payload: KonnectereEvents[K]) => void;

export interface EventBus {
  on<K extends keyof KonnectereEvents>(event: K, handler: EventHandler<K>): () => void;
  off<K extends keyof KonnectereEvents>(event: K, handler: EventHandler<K>): void;
  emit<K extends keyof KonnectereEvents>(event: K, payload: KonnectereEvents[K]): void;
}

export function createEventBus(): EventBus {
  const handlers = new Map<keyof KonnectereEvents, Set<(payload: never) => void>>();
  // Sin `this`: `on`/`off`/`emit` funcionan desestructurados (`const { on } = bus`).
  const off: EventBus['off'] = (event, handler) => {
    handlers.get(event)?.delete(handler as (payload: never) => void);
  };
  return {
    on(event, handler) {
      const set = handlers.get(event) ?? new Set();
      set.add(handler as (payload: never) => void);
      handlers.set(event, set);
      return () => off(event, handler);
    },
    off,
    emit(event, payload) {
      for (const handler of [...(handlers.get(event) ?? [])]) {
        (handler as (value: typeof payload) => void)(payload);
      }
    },
  };
}
