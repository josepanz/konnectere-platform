import { Redis } from 'ioredis';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SessionModule } from './session.module.js';

describe('SessionModule al apagar', () => {
  afterEach(() => vi.restoreAllMocks());

  it('cierra el cliente Redis que creó desde redisUrl', async () => {
    const quit = vi.spyOn(Redis.prototype, 'quit').mockResolvedValue('OK');
    const client = new Redis({ lazyConnect: true });
    await new SessionModule(client, { redisUrl: 'redis://localhost:6379' }).onApplicationShutdown();
    expect(quit).toHaveBeenCalledOnce();
  });

  it('no cierra un cliente inyectado (compartido por el host allinone)', async () => {
    const quit = vi.spyOn(Redis.prototype, 'quit').mockResolvedValue('OK');
    const client = new Redis({ lazyConnect: true });
    await new SessionModule(client, { redis: client }).onApplicationShutdown();
    expect(quit).not.toHaveBeenCalled();
  });
});
