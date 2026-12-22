import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { JwtSessionStore, SessionTooLargeError } from './jwt-session.store.js';
import { sessionOptionsFromEnv, SessionModule } from './session.module.js';
import { type NewSession, type RedisWritable, RedisSessionStore } from './session.store.js';
import { baseSession } from './testing.js';

class FakeRedis implements RedisWritable {
  readonly data = new Map<string, { value: string; ttl: number }>();
  async get(key: string) {
    return this.data.get(key)?.value ?? null;
  }
  async set(key: string, value: string, _mode: 'EX', seconds: number) {
    this.data.set(key, { value, ttl: seconds });
    return 'OK';
  }
  async del(...keys: string[]) {
    for (const key of keys) this.data.delete(key);
    return keys.length;
  }
}

const { sid: _sid, createdAt: _createdAt, ...base } = baseSession;
const draft = (over: Partial<NewSession> = {}): NewSession =>
  ({ ...base, permissions: [...base.permissions], roles: [], ...over }) as NewSession;

const key = (kid: string) => ({ kid, secret: randomBytes(32).toString('base64url') });

describe('RedisSessionStore (lectura y escritura)', () => {
  it('create/get/touch/destroy/rotate', async () => {
    const redis = new FakeRedis();
    const store = new RedisSessionStore(redis, {});
    const created = await store.create(draft());
    expect(created.sid).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(redis.data.get(`knx:sess:${created.sid}`)?.ttl).toBeGreaterThan(0);
    expect((await store.get(created.sid))?.userId).toBe('u1');

    const touched = await store.touch(created.sid, {
      ...created.session,
      expiresAt: Date.now() + 120_000,
    });
    expect(touched.sid).toBe(created.sid);
    expect(redis.data.get(`knx:sess:${created.sid}`)?.ttl).toBeGreaterThan(60);

    const rotated = await store.rotate(created.sid, draft());
    expect(rotated.sid).not.toBe(created.sid);
    expect(await store.get(created.sid)).toBeNull();
    expect(await store.get(rotated.sid)).not.toBeNull();

    await store.destroy(rotated.sid);
    expect(await store.get(rotated.sid)).toBeNull();
  });
  it('rechaza expiradas, sid inválido y clientes de sólo lectura', async () => {
    const store = new RedisSessionStore(new FakeRedis(), {});
    await expect(store.create(draft({ expiresAt: 1 }))).rejects.toThrow('expiró');
    await expect(store.touch('../x', {} as never)).rejects.toThrow('sid inválido');
    await store.destroy('../x');
    const readOnly = new RedisSessionStore({ get: async () => null }, {});
    await expect(readOnly.create(draft())).rejects.toThrow('no soporta escritura');
  });
  it('respeta keyPrefix', async () => {
    const redis = new FakeRedis();
    const store = new RedisSessionStore(redis, { keyPrefix: 'x:' });
    const { sid } = await store.create(draft());
    expect(redis.data.has(`x:${sid}`)).toBe(true);
  });
});

describe('JwtSessionStore', () => {
  const k1 = key('k1');
  const k2 = key('k2');
  const make = (keys = [k1], extra = {}) => new JwtSessionStore({ jwt: { keys, ...extra } });

  it('create/get/touch/rotate/destroy', async () => {
    const store = make();
    const created = await store.create(draft());
    expect(created.sid.split('.')).toHaveLength(5);
    expect((await store.get(created.sid))?.userId).toBe('u1');
    const touched = await store.touch(created.sid, {
      ...created.session,
      permissions: ['crm:contacts.write'],
    });
    expect((await store.get(touched.sid))?.permissions).toEqual(['crm:contacts.write']);
    const rotated = await store.rotate(created.sid, draft());
    expect(rotated.session.sid).not.toBe(created.session.sid);
    await expect(store.destroy()).resolves.toBeUndefined();
  });
  it('cifra de verdad: el payload no es legible', async () => {
    const { sid } = await make().create(draft());
    expect(Buffer.from(sid.split('.')[3] ?? '', 'base64url').toString('utf8')).not.toContain('u1');
  });
  it('rotación de claves: descifra con la anterior, cifra con la activa', async () => {
    const old = await make([k1]).create(draft());
    const rotating = make([k2, k1], { activeKid: 'k2' });
    expect((await rotating.get(old.sid))?.userId).toBe('u1');
    const fresh = await rotating.touch(old.sid, old.session);
    expect(await make([k2]).get(fresh.sid)).not.toBeNull();
    expect(await make([k1]).get(fresh.sid)).toBeNull();
  });
  it('rechaza expirada, manipulada, basura y clave desconocida', async () => {
    const store = make();
    const { sid } = await store.create(draft());
    expect(await store.get(sid, Date.now() + 10 * 60_000)).toBeNull();
    // Manipula el primer carácter del tag (bits completos): reemplazar el final por un valor fijo a veces no cambia
    // los bytes decodificados (último carácter base64url con bits de relleno) y el test fallaba de forma intermitente.
    const tagAt = sid.lastIndexOf('.') + 1;
    const flipped = sid[tagAt] === 'A' ? 'B' : 'A';
    expect(await store.get(`${sid.slice(0, tagAt)}${flipped}${sid.slice(tagAt + 1)}`)).toBeNull();
    expect(await store.get('abc')).toBeNull();
    expect(await store.get('')).toBeNull();
    expect(await make([k2]).get(sid)).toBeNull();
  });
  it('error claro si excede el tamaño', async () => {
    const store = make([k1], { maxBytes: 300 });
    await expect(store.create(draft({ roles: ['r'.repeat(2000)] }))).rejects.toBeInstanceOf(
      SessionTooLargeError,
    );
    await expect(store.create(draft({ roles: ['r'.repeat(2000)] }))).rejects.toThrow(
      /SESSION_STRATEGY=redis/,
    );
  });
  it('valida configuración', () => {
    expect(() => new JwtSessionStore({})).toThrow('al menos una clave');
    expect(() => new JwtSessionStore({ jwt: { keys: [{ kid: 'a', secret: 'abc' }] } })).toThrow(
      '32 bytes',
    );
    expect(() => make([k1], { activeKid: 'nope' })).toThrow('activeKid');
  });
});

describe('sessionOptionsFromEnv / SessionModule.forRoot', () => {
  it('redis por defecto', () => {
    expect(sessionOptionsFromEnv({ REDIS_URL: 'redis://x' })).toEqual({
      strategy: 'redis',
      redisUrl: 'redis://x',
      cookies: { prefix: 'knx', secure: true },
      origins: { allowedOrigins: [], allowSameSite: false },
    });
    expect(() => sessionOptionsFromEnv({})).toThrow('REDIS_URL');
  });
  it('jwt desde env', () => {
    const k = key('a');
    const opts = sessionOptionsFromEnv({
      SESSION_STRATEGY: 'jwt',
      SESSION_JWT_KEYS: `${k.kid}:${k.secret}`,
      SESSION_JWT_ACTIVE_KID: 'a',
      SESSION_JWT_MAX_BYTES: '3000',
    });
    expect(opts.jwt).toEqual({ keys: [k], activeKid: 'a', maxBytes: 3000 });
    expect(() => sessionOptionsFromEnv({ SESSION_STRATEGY: 'x' })).toThrow('inválida');
    expect(() =>
      sessionOptionsFromEnv({ SESSION_STRATEGY: 'jwt', SESSION_JWT_KEYS: 'sinformato' }),
    ).toThrow('formato');
  });
  it('SESSION_JWT_MAX_BYTES no numérico o no positivo falla al arrancar', () => {
    const k = key('a');
    const base = { SESSION_STRATEGY: 'jwt', SESSION_JWT_KEYS: `${k.kid}:${k.secret}` };
    for (const bad of ['abc', '0', '-5', '1.5', 'NaN', '  ']) {
      expect(() => sessionOptionsFromEnv({ ...base, SESSION_JWT_MAX_BYTES: bad })).toThrow(
        'SESSION_JWT_MAX_BYTES',
      );
    }
    expect(() => new JwtSessionStore({ jwt: { keys: [k], maxBytes: Number.NaN } })).toThrow(
      'maxBytes',
    );
  });
  it('lee SERVICE_API_KEYS (redis y jwt) y la valida', () => {
    const hash = 'a'.repeat(64);
    const redis = sessionOptionsFromEnv({
      REDIS_URL: 'redis://x',
      SERVICE_API_KEYS: `crm:${hash}`,
    });
    expect(redis.serviceKeys?.get('crm')).toBe(hash);
    const k = key('a');
    const jwt = sessionOptionsFromEnv({
      SESSION_STRATEGY: 'jwt',
      SESSION_JWT_KEYS: `${k.kid}:${k.secret}`,
      SERVICE_API_KEYS: `adm:${hash}`,
    });
    expect(jwt.serviceKeys?.get('adm')).toBe(hash);
    expect(() =>
      sessionOptionsFromEnv({ REDIS_URL: 'redis://x', SERVICE_API_KEYS: 'crm:nothex' }),
    ).toThrow('SERVICE_API_KEYS');
  });
  it('forRoot valida y elige proveedor', () => {
    expect(() => SessionModule.forRoot({})).toThrow('redisUrl');
    expect(() => SessionModule.forRoot({ strategy: 'jwt' })).toThrow('jwt.keys');
    const mod = SessionModule.forRoot({ strategy: 'jwt', jwt: { keys: [key('a')] } });
    expect(mod.exports).toBeDefined();
  });
});
