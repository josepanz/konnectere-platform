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
