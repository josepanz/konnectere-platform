import { describe, expect, it, vi } from 'vitest';
import { createEventBus } from './events.js';

describe('event bus', () => {
  it('emite a suscriptores y permite desuscribir', () => {
    const bus = createEventBus();
    const handler = vi.fn();
    const off = bus.on('navigate', handler);
    bus.emit('navigate', { to: '/x' });
    off();
    bus.emit('navigate', { to: '/y' });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith({ to: '/x' });
  });
});

describe('event bus desestructurado', () => {
  it('on, off y emit funcionan sin `this`', () => {
    const { on, off, emit } = createEventBus();
    const handler = vi.fn();
    const unsubscribe = on('navigate', handler);
    emit('navigate', { to: '/x' });
    expect(() => unsubscribe()).not.toThrow();
    emit('navigate', { to: '/y' });
    on('navigate', handler);
    off('navigate', handler);
    emit('navigate', { to: '/z' });
    expect(handler).toHaveBeenCalledTimes(1);
  });
});

describe('eventos de notificaciones', () => {
  it('tipa unread-count y received', () => {
    const bus = createEventBus();
    const counts: number[] = [];
    bus.on('notifications:unread-count', ({ count }) => counts.push(count));
    bus.emit('notifications:unread-count', { count: 3 });
    expect(counts).toEqual([3]);
  });
});
