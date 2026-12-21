import type { IncomingMessage, ServerResponse } from 'node:http';
import type { BffApp, CreateAppArgs, CreateAppFn } from './host.js';

export interface FakeBffState {
  created: CreateAppArgs[];
  closed: string[];
  ready: boolean;
  /** Sin `health/ready` (como la plantilla proxy). */
  noReady?: boolean;
  delayMs?: number;
}

/** BFF falso con la misma forma que `createApp` de un BFF real (sin Nest): health, eco de env y demora opcional. */
export function fakeBff(id: string, state: FakeBffState, onSignal?: () => void): CreateAppFn {
  return async (args) => {
    state.created.push(args);
    // Como `enableShutdownHooks()` de Nest: el host debe quitar estos listeners.
    if (onSignal) process.on('SIGTERM', onSignal);
    const listener = (req: IncomingMessage, res: ServerResponse) => {
      const path = (req.url ?? '').split('?')[0] ?? '';
      const reply = (status: number, body: unknown) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (path === `/${args.prefix}/health`) return reply(200, { status: 'ok' });
      if (path === `/${args.prefix}/health/ready` && !state.noReady)
        return reply(state.ready ? 200 : 503, { status: state.ready ? 'ok' : 'error' });
      if (path === `/${args.prefix}/whoami`) {
        const send = () =>
          reply(200, {
            id,
            db: args.env.DATABASE_URL ?? null,
            shared: args.env.LOG_LEVEL ?? null,
            redis: args.redis !== undefined,
          });
        if (state.delayMs) setTimeout(send, state.delayMs);
        else send();
        return undefined;
      }
      return reply(404, { status: 404 });
    };
    const app: BffApp = {
      init: () => Promise.resolve(),
      close: () => {
        state.closed.push(id);
        return Promise.resolve();
      },
      getHttpAdapter: () => ({ getInstance: () => listener }),
    };
    return app;
  };
}
