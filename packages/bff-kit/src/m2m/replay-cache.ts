/** Anti-replay de `jti`: `consume` devuelve `true` solo la primera vez que se ve el identificador. */
export interface ReplayCache {
  consume(jti: string, ttlSeconds: number): Promise<boolean>;
}

/** En memoria (un proceso). Con varias réplicas del core usar `RedisReplayCache`. */
export class MemoryReplayCache implements ReplayCache {
  private readonly seen = new Map<string, number>();

  constructor(
    private readonly maxEntries = 100_000,
    private readonly now: () => number = Date.now,
  ) {}

  // eslint-disable-next-line @typescript-eslint/require-await -- la interfaz es asíncrona; así un error llega como rechazo
  async consume(jti: string, ttlSeconds: number): Promise<boolean> {
    const now = this.now();
    if (this.seen.size >= this.maxEntries) this.evict(now);
    const expiry = this.seen.get(jti);
    if (expiry !== undefined && expiry > now) return false;
    this.seen.set(jti, now + ttlSeconds * 1000);
    return true;
  }

  private evict(now: number): void {
    for (const [key, expiry] of this.seen) if (expiry <= now) this.seen.delete(key);
    // Si sigue lleno, falla cerrado: no se aceptan más `jti` hasta que venzan (nunca se olvida uno vigente).
    if (this.seen.size >= this.maxEntries) throw new Error('caché anti-replay llena');
  }
}

/** Subconjunto de ioredis que necesita `RedisReplayCache`. */
export interface RedisSetNx {
  set(key: string, value: string, mode: 'EX', seconds: number, flag: 'NX'): Promise<unknown>;
}

/** Compartido entre réplicas: `SET key 1 EX ttl NX`. */
export class RedisReplayCache implements ReplayCache {
  constructor(
    private readonly redis: RedisSetNx,
    private readonly prefix = 'knx:jti:',
  ) {}

  async consume(jti: string, ttlSeconds: number): Promise<boolean> {
    return (
      (await this.redis.set(
        `${this.prefix}${jti}`,
        '1',
        'EX',
        Math.max(1, Math.ceil(ttlSeconds)),
        'NX',
      )) === 'OK'
    );
  }
}
