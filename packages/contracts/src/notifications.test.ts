import { describe, expect, it } from 'vitest';
import {
  NOTIFICATION_HEARTBEAT_MS,
  NOTIFICATION_ROUTES,
  NOTIFICATION_STREAM_EVENTS,
  notificationPath,
} from './notifications.js';

describe('notifications contract', () => {
  it('resuelve rutas con id escapado', () => {
    expect(notificationPath(NOTIFICATION_ROUTES.read, 'a/b')).toBe('/notifications/me/a%2Fb/read');
    expect(notificationPath(NOTIFICATION_ROUTES.remove, '1')).toBe('/notifications/me/1');
    expect(notificationPath(NOTIFICATION_ROUTES.pushSubscription, '9')).toBe(
      '/push/subscriptions/9',
    );
  });
  it('expone eventos SSE y heartbeat', () => {
    expect(NOTIFICATION_STREAM_EVENTS.created).toBe('notification.created');
    expect(NOTIFICATION_HEARTBEAT_MS).toBe(25_000);
  });
});
