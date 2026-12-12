/** Severidad visual de una notificación. */
export type NotificationSeverity = 'info' | 'success' | 'warning' | 'error';

/** Notificación del centro de notificaciones de un usuario. */
export interface Notification {
  id: string;
  title: string;
  body: string;
  category: string;
  severity: NotificationSeverity;
  link?: string;
  data?: Record<string, unknown>;
  /** ISO 8601; `null` si no fue leída. */
  readAt: string | null;
  /** ISO 8601. */
  createdAt: string;
}

export interface NotificationPage {
  items: Notification[];
  nextCursor: string | null;
}

export interface UnreadCount {
  count: number;
}

/** Cuerpo de `POST /push/subscriptions`. */
export interface PushSubscriptionRequest {
  kind: 'webpush' | 'fcm';
  /** Token de registro (FCM). */
  token?: string;
  /** Suscripción del navegador (`PushSubscription.toJSON()`). */
  subscription?: PushSubscriptionJson;
}

/** Forma serializada de una `PushSubscription` del navegador. */
export interface PushSubscriptionJson {
  endpoint: string;
  expirationTime?: number | null;
  keys?: Record<string, string>;
}

export interface VapidPublicKey {
  key: string | null;
}

/** Identificador del módulo de contenido (baseUrl `/api/content/v1`). */
export const CONTENT_MODULE_ID = 'content';

/**
 * Rutas relativas al `baseUrl` del módulo (`/api/content/v1`).
 * Las que llevan `:id` se resuelven con los helpers `notificationPath`.
 */
export const NOTIFICATION_ROUTES = {
  /** GET ?cursor&limit&unread=true -> NotificationPage */
  list: '/notifications/me',
  /** GET -> UnreadCount */
  unreadCount: '/notifications/me/unread-count',
  /** POST (204) */
  read: '/notifications/me/:id/read',
  /** POST (204) */
  readAll: '/notifications/me/read-all',
  /** DELETE (204) */
  remove: '/notifications/me/:id',
  /** GET (SSE): `notification.created`, `notification.read`, `unread-count`; comentario de heartbeat cada 25 s */
  stream: '/notifications/me/stream',
  /** POST (201) PushSubscriptionRequest */
  pushSubscriptions: '/push/subscriptions',
  /** DELETE (204) */
  pushSubscription: '/push/subscriptions/:id',
  /** GET -> VapidPublicKey */
  vapidPublicKey: '/push/vapid-public-key',
} as const;

/** Nombres de los eventos SSE de `NOTIFICATION_ROUTES.stream`. */
export const NOTIFICATION_STREAM_EVENTS = {
  created: 'notification.created',
  read: 'notification.read',
  unreadCount: 'unread-count',
} as const;

/** Intervalo del heartbeat SSE (comentario `: ping`). */
export const NOTIFICATION_HEARTBEAT_MS = 25_000;

/** Reemplaza `:id` en una ruta de `NOTIFICATION_ROUTES`. */
export function notificationPath(
  route:
    | typeof NOTIFICATION_ROUTES.read
    | typeof NOTIFICATION_ROUTES.remove
    | typeof NOTIFICATION_ROUTES.pushSubscription,
  id: string,
): string {
  return route.replace(':id', encodeURIComponent(id));
}
