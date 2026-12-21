import { generateKeyPairSync } from 'node:crypto';
import { SignJWT } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { ActorAssertionSigner } from '../proxy/actor-assertion.js';
import { bodyHash } from './common.js';
import { ActorRejectedError, createActorVerifier, type VerifiedActor } from './actor-verifier.js';
import { ClientRejectedError, createClientTokenVerifier } from './client-verifier.js';
import { m2mMiddleware, type M2mRejection, type M2mRequest } from './middleware.js';
import { MemoryReplayCache } from './replay-cache.js';

const CORE = 'https://core.example.test';
const URL_ORDERS = `${CORE}/api/orders/42`;
let privateKey: string;
let otherKey: string;
let signer: ActorAssertionSigner;

const actor = {
  id: 'u1',
  email: 'ana@acme.test',
  permissions: ['orders:orders.write'],
  roles: ['ops'],
};
const config = (key: string) => ({
  alg: 'EdDSA' as const,
  key,
  kid: 'k1',
  issuer: 'acme-proxy',
  audience: 'core-api',
});

beforeAll(() => {
  const pem = () =>
    generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
  privateKey = pem();
  otherKey = pem();
  signer = new ActorAssertionSigner(config(privateKey));
});

const verifier = (extra = {}) =>
  createActorVerifier({
    audience: 'core-api',
    issuer: 'acme-proxy',
    keys: { jwks: signer.publicJwks() },
    replay: new MemoryReplayCache(),
    ...extra,
  });
const sign = (over: Partial<{ method: string; url: string; body: string; now: number }> = {}) =>
  signer.sign(
    {
      actor,
      method: over.method ?? 'PUT',
      url: over.url ?? URL_ORDERS,
      body: over.body ?? '{"a":1}',
      traceId: 'a'.repeat(32),
    },
    over.now,
  );
const code = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return 'ok';
  } catch (error) {
    return error instanceof ActorRejectedError ? error.code : `otro:${String(error)}`;
  }
};
const input = (
  assertion: string | undefined,
  over: Partial<{ method: string; url: string; body: string }> = {},
) => ({
  assertion,
  method: over.method ?? 'PUT',
  url: over.url ?? URL_ORDERS,
  body: over.body ?? '{"a":1}',
});

describe('aserción del actor: firma y verificación', () => {
  it('una aserción válida entrega el actor con sus permisos y el traceId', async () => {
    const result = await verifier().verify(input(await sign()));
    expect(result).toMatchObject({
      id: 'u1',
      email: 'ana@acme.test',
      permissions: ['orders:orders.write'],
      roles: ['ops'],
      traceId: 'a'.repeat(32),
      issuer: 'acme-proxy',
    });
  });

  it('ataque: vencida', async () => {
    const old = await sign({ now: Date.now() - 5 * 60_000 });
    expect(await code(verifier().verify(input(old)))).toBe('expired');
  });

  it('ataque: firma inválida (clave de otro emisor) y alg none', async () => {
    const forged = await new ActorAssertionSigner(config(otherKey)).sign({
      actor,
      method: 'PUT',
      url: URL_ORDERS,
      body: '{"a":1}',
      traceId: 't',
    });
    expect(await code(verifier().verify(input(forged)))).toBe('invalid-signature');
    const none = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from('{"sub":"admin","aud":"core-api"}').toString('base64url')}.`;
    expect(['invalid-signature', 'malformed']).toContain(
      await code(verifier().verify(input(none))),
    );
  });

  it('ataque: replay del mismo jti', async () => {
    const v = verifier();
    const assertion = await sign();
    expect(await code(v.verify(input(assertion)))).toBe('ok');
    expect(await code(v.verify(input(assertion)))).toBe('replay');
  });

  it('ataque: htu distinto (otra ruta) y htm distinto (otro método)', async () => {
    const assertion = await sign();
    expect(await code(verifier().verify(input(assertion, { url: `${CORE}/api/orders/43` })))).toBe(
      'htu',
    );
    expect(await code(verifier().verify(input(await sign(), { method: 'DELETE' })))).toBe('htm');
    expect(
      await code(
        verifier().verify(input(await sign(), { url: 'https://evil.example.test/api/orders/42' })),
      ),
    ).toBe('htu');
  });

  it('ataque: cuerpo alterado y query agregada', async () => {
    expect(await code(verifier().verify(input(await sign(), { body: '{"a":2}' })))).toBe(
      'body-hash',
    );
    expect(
      await code(verifier().verify(input(await sign(), { url: `${URL_ORDERS}?admin=true` }))),
    ).toBe('query-hash');
    const withQuery = await sign({ url: `${URL_ORDERS}?page=1` });
    expect(await code(verifier().verify(input(withQuery, { url: `${URL_ORDERS}?page=1` })))).toBe(
      'ok',
    );
    expect(
      await code(
        verifier().verify(
          input(await sign({ url: `${URL_ORDERS}?page=1` }), { url: `${URL_ORDERS}?page=2` }),
        ),
      ),
    ).toBe('query-hash');
  });

  it('ataque: audiencia o emisor incorrectos, ausente o malformada', async () => {
    expect(await code(verifier({ audience: 'otro-core' }).verify(input(await sign())))).toBe(
      'audience',
    );
    expect(await code(verifier({ issuer: 'otro' }).verify(input(await sign())))).toBe('issuer');
    expect(await code(verifier().verify(input(undefined)))).toBe('missing');
    expect(await code(verifier().verify(input('no-es-un-jwt')))).toBe('malformed');
  });

  it('ataque: aserción con vida mayor a 60 s aunque esté firmada', async () => {
    const long = await new SignJWT({ htm: 'GET', htu: URL_ORDERS })
      .setProtectedHeader({ alg: 'EdDSA' })
      .setIssuer('acme-proxy')
      .setAudience('core-api')
      .setSubject('u1')
      .setIssuedAt()
      .setExpirationTime('10m')
      .setJti('x1')
      .sign((await import('node:crypto')).createPrivateKey(privateKey));
    expect(await code(verifier().verify(input(long, { method: 'GET' })))).toBe('claims');
  });

  it('GET sin cuerpo no exige hash; una mutación sin hash firmado se rechaza', async () => {
    expect(
      await code(
        verifier().verify(input(await sign({ method: 'GET' }), { method: 'GET', body: '' })),
      ),
    ).toBe('ok');
    const noHash = await new SignJWT({ htm: 'PUT', htu: URL_ORDERS })
      .setProtectedHeader({ alg: 'EdDSA' })
      .setIssuer('acme-proxy')
      .setAudience('core-api')
      .setSubject('u1')
      .setIssuedAt()
      .setExpirationTime('30s')
      .setJti('x2')
      .sign((await import('node:crypto')).createPrivateKey(privateKey));
    expect(await code(verifier().verify(input(noHash)))).toBe('body-hash');
  });

  it('HS256 con secreto compartido y validaciones de configuración', async () => {
    const secret = 's'.repeat(40);
    const hs = new ActorAssertionSigner({
      alg: 'HS256',
      key: secret,
      issuer: 'acme-proxy',
      audience: 'core-api',
    });
    const v = createActorVerifier({
      audience: 'core-api',
      keys: { secret },
      replay: new MemoryReplayCache(),
    });
    expect(
      (
        await v.verify(
          input(
            await hs.sign({ actor, method: 'PUT', url: URL_ORDERS, body: '{"a":1}', traceId: 't' }),
          ),
        )
      ).id,
    ).toBe('u1');
    expect(hs.publicJwks()).toEqual({ keys: [] });
    expect(
      () => new ActorAssertionSigner({ alg: 'HS256', key: 'corta', issuer: 'a', audience: 'b' }),
    ).toThrow(/32 bytes/);
    expect(() => new ActorAssertionSigner({ ...config(privateKey), ttlSeconds: 61 })).toThrow(
      /entre 1 y 60/,
    );
    expect(() => new ActorAssertionSigner({ ...config(privateKey), alg: 'ES256' })).toThrow(/EC/);
    expect(() =>
      createActorVerifier({
        audience: 'a',
        keys: { secret },
        algorithms: ['EdDSA'],
        replay: new MemoryReplayCache(),
      }),
    ).toThrow(/HS256/);
  });
});

describe('MemoryReplayCache', () => {
  it('vencido el TTL el jti puede reutilizarse y una caché llena falla cerrado', async () => {
    let now = 0;
    const cache = new MemoryReplayCache(2, () => now);
    expect(await cache.consume('a', 10)).toBe(true);
    expect(await cache.consume('a', 10)).toBe(false);
    now = 11_000;
    expect(await cache.consume('a', 10)).toBe(true);
    expect(await cache.consume('b', 10)).toBe(true);
    await expect(cache.consume('c', 10)).rejects.toThrow(/llena/);
  });
});

describe('token del cliente M2M', () => {
  const secret = 'c'.repeat(40);
  const client = createClientTokenVerifier({
    issuer: 'https://idp.example.test',
    audience: 'core-api',
    keys: { secret },
  });
  const token = (claims: Record<string, unknown>, aud = 'core-api') =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer('https://idp.example.test')
      .setAudience(aud)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode(secret));

  it('acepta un token con client_id y scopes; exige scopes', async () => {
    const identity = await client.verify(
      `Bearer ${await token({ client_id: 'proxy', scope: 'orders:read orders:write' })}`,
    );
    expect(identity).toEqual({ clientId: 'proxy', scopes: ['orders:read', 'orders:write'] });
    expect(() => client.requireScopes(identity, ['orders:read'])).not.toThrow();
    expect(() => client.requireScopes(identity, ['orders:admin'])).toThrow(ClientRejectedError);
  });

  it('rechaza audiencia incorrecta, cabecera ausente o malformada', async () => {
    await expect(
      client.verify(`Bearer ${await token({ client_id: 'p' }, 'otra')}`),
    ).rejects.toMatchObject({ status: 401 });
    await expect(client.verify(undefined)).rejects.toMatchObject({
      status: 401,
      reason: 'missing',
    });
    await expect(client.verify('Basic abc')).rejects.toMatchObject({ status: 401 });
  });
});

describe('m2mMiddleware', () => {
  const secret = 'c'.repeat(40);
  const makeClient = () =>
    createClientTokenVerifier({
      issuer: 'https://idp.example.test',
      audience: 'core-api',
      keys: { secret },
    });
  const bearer = async (scope: string) =>
    `Bearer ${await new SignJWT({ client_id: 'proxy', scope }).setProtectedHeader({ alg: 'HS256' }).setIssuer('https://idp.example.test').setAudience('core-api').setIssuedAt().setExpirationTime('5m').sign(new TextEncoder().encode(secret))}`;

  async function run(over: {
    headers?: Record<string, string | undefined>;
    method?: string;
    url?: string;
    rawBody?: string;
    scope?: string;
    required?: string[];
  }) {
    const rejections: M2mRejection[] = [];
    const assertion = await sign({
      method: over.method ?? 'PUT',
      url: `${CORE}${over.url ?? '/api/orders/42'}`,
      body: over.rawBody ?? '{"a":1}',
    });
    const req: M2mRequest = {
      method: over.method ?? 'PUT',
      originalUrl: over.url ?? '/api/orders/42',
      headers: {
        authorization: await bearer(over.scope ?? 'orders:write'),
        'x-actor-assertion': assertion,
        ...over.headers,
      },
      rawBody: over.rawBody ?? '{"a":1}',
    };
    const out = { status: 200, body: '', headers: {} as Record<string, string> };
    const res = {
      status(code: number) {
        out.status = code;
        return res;
      },
      setHeader(name: string, value: string) {
        out.headers[name] = value;
      },
      end(body?: string) {
        out.body = body ?? '';
      },
    };
    let nextCalled = false;
    await m2mMiddleware({
      client: makeClient(),
      actor: verifier(),
      baseUrl: CORE,
      requiredScopes: over.required ?? ['orders:write'],
      onRejected: (r) => void rejections.push(r),
    })(req, res, () => {
      nextCalled = true;
    });
    return { req, out, nextCalled, rejections };
  }

  it('flujo feliz: deja req.actor y req.client', async () => {
    const { req, nextCalled } = await run({});
    expect(nextCalled).toBe(true);
    expect((req.actor as VerifiedActor).id).toBe('u1');
    expect(req.client?.clientId).toBe('proxy');
  });

  it('ataque: header de actor plano se ignora (y se elimina) cuando no hay aserción', async () => {
    const { req, out, nextCalled, rejections } = await run({
      headers: {
        'x-actor-assertion': undefined,
        'x-actor-email': 'admin@acme.test',
        'x-user-email': 'admin@acme.test',
      },
    });
    expect(nextCalled).toBe(false);
    expect(out.status).toBe(401);
    expect(req.actor).toBeUndefined();
    expect(req.headers['x-actor-email']).toBeUndefined();
    expect(req.headers['x-user-email']).toBeUndefined();
    expect(rejections[0]).toMatchObject({ kind: 'actor', code: 'missing', clientId: 'proxy' });
  });

  it('ataque: scope insuficiente -> 403 sin detalles internos', async () => {
    const { out, nextCalled, rejections } = await run({ scope: 'orders:read' });
    expect(nextCalled).toBe(false);
    expect(out.status).toBe(403);
    expect(out.headers['Content-Type']).toBe('application/problem+json');
    expect(JSON.parse(out.body)).toEqual({
      type: 'about:blank',
      title: 'Acceso denegado',
      status: 403,
    });
    expect(rejections[0]).toMatchObject({ kind: 'client', code: 'scope' });
  });

  it('ataque: cuerpo alterado tras la firma -> 401 y hook M2M_ACTOR_REJECTED', async () => {
    const assertion = await sign({ body: '{"a":1}' });
    const { out, rejections } = await run({
      rawBody: '{"a":999}',
      headers: { 'x-actor-assertion': assertion },
    });
    expect(out.status).toBe(401);
    expect(rejections[0]).toMatchObject({
      kind: 'actor',
      code: 'body-hash',
      method: 'PUT',
      path: '/api/orders/42',
    });
    expect(out.body).not.toContain('body-hash');
  });

  it('usa el hash del cuerpo parseado como alternativa al rawBody', () => {
    expect(bodyHash('{"a":1}')).toBe(bodyHash(JSON.stringify({ a: 1 })));
  });
});
