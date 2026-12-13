import { mkdtempSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BadRequestException, type CallHandler } from '@nestjs/common';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { contextFor } from '../testing.js';
import { PermissionsGuard, RequirePermissions } from '../permissions.guard.js';
import { Reflector } from '@nestjs/core';
import { ForbiddenException } from '@nestjs/common';
import {
  applyAuditContext,
  currentAuditContext,
  runWithAuditContext,
  withAuditContext,
} from './context.js';
import { dataAuditConfigFromEnv } from './config.js';
import { HttpAuditEventSink, MAX_ATTEMPTS, MAX_QUEUE, NoopAuditEventSink } from './audit-events.js';
import { DataAuditController } from './data-audit.controller.js';
import {
  DataAuditInterceptor,
  actorOf,
  contextOf,
  reasonOf,
  type AuditRequest,
} from './data-audit.interceptor.js';
import { DataAuditModule } from './data-audit.module.js';
import {
  DataAuditService,
  assertIdentifier,
  clampLimit,
  rowToChange,
} from './data-audit.service.js';
import { buildAuditMigrationSql, hasAuditBase } from './migration.js';
import { cleanText, maskIp, shortHash, summarizeUserAgent } from './sanitize.js';
import { runCli, parseCliArgs, tablesFromFlags } from '../cli.js';
import type { TransactionalClient } from './types.js';

describe('sanitize', () => {
  it('enmascara IPv4, IPv4-mapeada e IPv6 y descarta lo inválido', () => {
    expect(maskIp('10.20.30.40')).toBe('10.20.30.x');
    expect(maskIp('::ffff:10.20.30.40')).toBe('10.20.30.x');
    expect(maskIp('2001:db8:85a3:8d3:1319:8a2e:370:7348')).toBe('2001:db8:85a3::x');
    expect(maskIp('nope')).toBe('');
    expect(maskIp(undefined)).toBe('');
  });
  it('resume el user-agent', () => {
    expect(
      summarizeUserAgent('Mozilla/5.0 (Windows NT 10.0) AppleWebKit Chrome/120.0 Safari/537.36'),
    ).toBe('Chrome / Windows');
    expect(summarizeUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17) Safari/604')).toBe(
      'Safari / iOS',
    );
    expect(summarizeUserAgent('curl/8.0')).toBe('curl');
    expect(summarizeUserAgent('rareza-xyz')).toBe('rareza-xyz');
    expect(summarizeUserAgent(undefined)).toBe('');
  });
  it('limpia texto y calcula hash corto', () => {
    expect(cleanText('a\nb\u0000c  ', 10)).toBe('a b c');
    expect(cleanText('abcdef', 3)).toBe('abc');
    expect(cleanText(undefined, 3)).toBe('');
    expect(shortHash('x')).toMatch(/^[a-f0-9]{16}$/);
  });
});

describe('configuración por entorno', () => {
  it('defaults seguros: activo fuera de producción, relay y eventos apagados', () => {
    const dev = dataAuditConfigFromEnv({});
    expect(dev).toMatchObject({ enabled: true, source: 'bff', warnings: [] });
    expect(dev.relay.enabled).toBe(false);
    expect(dev.events.enabled).toBe(false);
    expect(dataAuditConfigFromEnv({ NODE_ENV: 'production' }).enabled).toBe(false);
    expect(
      dataAuditConfigFromEnv({ NODE_ENV: 'production', DATA_AUDIT_ENABLED: 'true' }).enabled,
    ).toBe(true);
  });
  it('relay y eventos requieren URL: sin ella se desactivan con un aviso y no fallan', () => {
    const c = dataAuditConfigFromEnv({
      DATA_AUDIT_RELAY_ENABLED: 'true',
      AUDIT_EVENTS_ENABLED: '1',
    });
    expect(c.relay.enabled).toBe(false);
    expect(c.events.enabled).toBe(false);
    expect(c.warnings).toHaveLength(2);
  });
  it('relay con auditoría apagada se desactiva', () => {
    const c = dataAuditConfigFromEnv({
      DATA_AUDIT_ENABLED: 'false',
      DATA_AUDIT_RELAY_ENABLED: 'true',
      DATA_AUDIT_RELAY_URL: 'http://a/b',
    });
    expect(c.relay.enabled).toBe(false);
    expect(c.warnings[0]).toMatch(/DATA_AUDIT_ENABLED=false/);
  });
  it('lee URLs, claves, id de fuente y números', () => {
    const c = dataAuditConfigFromEnv({
      AUDIT_SOURCE_ID: 'crm-bff',
      DATA_AUDIT_RELAY_ENABLED: 'on',
      DATA_AUDIT_RELAY_URL: ' http://a/b ',
      DATA_AUDIT_RELAY_API_KEY: 'k',
      DATA_AUDIT_RELAY_INTERVAL_MS: '100',
      AUDIT_EVENTS_ENABLED: 'yes',
      AUDIT_EVENTS_INGEST_URL: 'http://a/e',
      AUDIT_EVENTS_API_KEY: 'e',
    });
    expect(c).toMatchObject({
      source: 'crm-bff',
      relay: { enabled: true, url: 'http://a/b', apiKey: 'k', intervalMs: 100 },
      events: { enabled: true, url: 'http://a/e', apiKey: 'e' },
    });
    expect(dataAuditConfigFromEnv({ SERVICE_NAME: 'svc' }).source).toBe('svc');
  });
  it('valores inválidos fallan al arrancar con mensaje claro', () => {
    expect(() => dataAuditConfigFromEnv({ DATA_AUDIT_ENABLED: 'quizas' })).toThrow(
      'DATA_AUDIT_ENABLED',
    );
    expect(() => dataAuditConfigFromEnv({ DATA_AUDIT_RELAY_BATCH_SIZE: '0' })).toThrow(
      'DATA_AUDIT_RELAY_BATCH_SIZE',
    );
  });
});

describe('contexto de auditoría', () => {
  it('applyAuditContext fija los seis GUC con parámetros', async () => {
    const q = vi.fn().mockResolvedValue([]);
    await applyAuditContext(
      { $queryRawUnsafe: q },
      {
        actor: 'user:1',
        reason: 'm\notivo',
        traceId: 't',
        ip: '1.2.3.x',
        userAgent: 'ua',
        source: 'http',
      },
    );
    const [sql, ...values] = q.mock.calls[0] as string[];
    expect(sql).toContain("set_config('knx.actor', $1, true)");
    for (const name of ['reason', 'trace_id', 'ip', 'user_agent', 'source'])
      expect(sql).toContain(`knx.${name}`);
    expect(values).toEqual(['user:1', 'm otivo', 't', '1.2.3.x', 'ua', 'http']);
  });
  it('withAuditContext abre la transacción, aplica el contexto y devuelve el resultado', async () => {
    const calls: string[] = [];
    const tx = {
      $queryRawUnsafe: vi.fn(async () => {
        calls.push('set');
        return [];
      }),
    };
    const client = {
      $queryRawUnsafe: vi.fn(),
      $transaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
    } as unknown as TransactionalClient<typeof tx>;
    const out = await withAuditContext(client, { actor: 'a' }, async () => {
      calls.push('fn');
      return currentAuditContext()?.actor;
    });
    expect(out).toBe('a');
    expect(calls).toEqual(['set', 'fn']);
    expect(currentAuditContext()).toBeUndefined();
  });
});

const request = (over: Partial<AuditRequest> = {}): AuditRequest => ({
  method: 'POST',
  headers: {},
  ...over,
});

describe('interceptor', () => {
  it('actor, motivo (header gana al cuerpo) y contexto completo', () => {
    expect(actorOf(request({ session: { userId: '7' } as never }))).toBe('user:7');
    expect(actorOf(request({ service: { id: 'admin-bff' } }))).toBe('service:admin-bff');
    expect(actorOf(request())).toBe('');
    expect(
      reasonOf(
        request({ headers: { 'x-change-reason': 'por header' }, body: { reason: 'cuerpo' } }),
      ),
    ).toBe('por header');
    expect(reasonOf(request({ body: { reason: 'cuerpo' } }))).toBe('cuerpo');
    expect(reasonOf(request({ body: { reason: 5 } }))).toBeUndefined();
    expect(reasonOf(request({ headers: { 'x-change-reason': 'x'.repeat(500) } }))).toHaveLength(
      200,
    );
    const ctx = contextOf(
      request({
        session: { userId: '7' } as never,
        requestId: 'req-12345678',
        ip: '10.0.0.9',
        headers: { 'user-agent': 'Firefox/100 Linux' },
      }),
    );
    expect(ctx).toMatchObject({
      actor: 'user:7',
      traceId: 'req-12345678',
      ip: '10.0.0.x',
      userAgent: 'Firefox / Linux',
      source: 'http',
    });
    expect(contextOf(request({ service: { id: 's' } })).source).toBe('m2m');
  });

  it('en requests mutantes el contexto es visible dentro del handler', async () => {
    const seen: Array<string | undefined> = [];
    const next: CallHandler = {
      handle: () =>
        new (of(1).constructor as typeof import('rxjs').Observable)((s) => {
          seen.push(currentAuditContext()?.actor);
          s.next(1);
          s.complete();
        }),
    };
    const ctx = contextFor({ method: 'POST', headers: {}, session: { userId: '9' } as never });
    const out = await new Promise((resolve) =>
      new DataAuditInterceptor()
        .intercept({ ...ctx, getType: () => 'http' } as never, next)
        .subscribe(resolve),
    );
    expect(out).toBe(1);
    expect(seen).toEqual(['user:9']);
    expect(currentAuditContext()).toBeUndefined();
  });

  it('en GET y en contextos no HTTP no fija contexto', () => {
    const next: CallHandler = { handle: vi.fn(() => of('x')) };
    const ctx = contextFor({ method: 'GET', headers: {} });
    new DataAuditInterceptor().intercept({ ...ctx, getType: () => 'http' } as never, next);
    new DataAuditInterceptor().intercept({ ...ctx, getType: () => 'rpc' } as never, next);
    expect(next.handle).toHaveBeenCalledTimes(2);
  });
});

describe('controller', () => {
  const service = {
    list: vi.fn().mockResolvedValue({ items: [] }),
    history: vi.fn(),
    verify: vi.fn().mockResolvedValue({ ok: true }),
  };
  const controller = new DataAuditController(service as unknown as DataAuditService);
  it('traduce query a filtros', async () => {
    await controller.list({
      table: 't',
      recordId: '1',
      actor: 'a',
      traceId: 'x',
      from: '2026-01-01',
      to: '2026-02-01',
      before: '9',
      limit: '5',
    });
    expect(service.list).toHaveBeenCalledWith({
      table: 't',
      recordId: '1',
      actor: 'a',
      traceId: 'x',
      from: new Date('2026-01-01'),
      to: new Date('2026-02-01'),
      before: 9,
      limit: 5,
    });
  });
  it('parámetros inválidos son 400', async () => {
    await expect(controller.list({ from: 'ayer' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(controller.list({ limit: '-1' })).rejects.toBeInstanceOf(BadRequestException);
    service.history.mockRejectedValueOnce(new RangeError('table inválido'));
    await expect(controller.history('a b', '1')).rejects.toBeInstanceOf(BadRequestException);
    service.verify.mockRejectedValueOnce(new Error('db'));
    await expect(controller.verify({})).rejects.toThrow('db');
  });
  it('verify acepta cuerpo ausente', async () => {
    await controller.verify(undefined);
    expect(service.verify).toHaveBeenCalledWith({
      table: undefined,
      recordId: undefined,
      fromSeq: undefined,
    });
  });
});

describe('servicio (helpers)', () => {
  it('limita y valida', () => {
    expect(clampLimit(undefined)).toBe(50);
    expect(clampLimit(9999)).toBe(500);
    expect(clampLimit(0)).toBe(1);
    expect(() => assertIdentifier('a-b', 'table')).toThrow(RangeError);
    expect(assertIdentifier('User_1', 'table')).toBe('User_1');
  });
  it('seq fuera de rango seguro falla', () => {
    const row = { seq: '9007199254740993', at: new Date(), table_name: 't' } as never;
    expect(() => rowToChange(row, 's')).toThrow(RangeError);
  });
  it('run sin auditoría activa no fija contexto', async () => {
    const tx = { $queryRawUnsafe: vi.fn() };
    const client = {
      $queryRawUnsafe: vi.fn(),
      $transaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
    } as unknown as TransactionalClient;
    const off = new DataAuditService(
      client,
      dataAuditConfigFromEnv({ DATA_AUDIT_ENABLED: 'false' }),
    );
    await runWithAuditContext({ actor: 'u' }, () => off.run(async () => 1));
    expect(tx.$queryRawUnsafe).not.toHaveBeenCalled();
    const on = new DataAuditService(client, dataAuditConfigFromEnv({ DATA_AUDIT_ENABLED: 'true' }));
    await runWithAuditContext({ actor: 'u' }, () => on.run(async () => 1, { reason: 'r' }));
    expect(tx.$queryRawUnsafe.mock.calls[0]?.slice(1, 3)).toEqual(['u', 'r']);
  });
});

describe('sink de eventos', () => {
  const cfg = (extra: Record<string, string> = {}) =>
    dataAuditConfigFromEnv({
      AUDIT_SOURCE_ID: 'crm-bff',
      AUDIT_EVENTS_ENABLED: 'true',
      AUDIT_EVENTS_INGEST_URL: 'http://a/e',
      AUDIT_EVENTS_API_KEY: 'k',
      ...extra,
    });
  const evt = { code: 'PERMISSION_DENIED', outcome: 'denied' as const, actor: 'user:1' };

  it('envía el lote con eventId, source y api key', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    const sink = new HttpAuditEventSink(cfg(), fetchMock);
    sink.emit(evt);
    await sink.flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [
      string,
      { headers: Record<string, string>; body: string },
    ];
    expect(url).toBe('http://a/e');
    expect(init.headers['x-api-key']).toBe('k');
    const body = JSON.parse(init.body) as {
      source: string;
      events: Array<{ eventId: string; occurredAt: string }>;
    };
    expect(body.source).toBe('crm-bff');
    expect(body.events[0]?.eventId).toMatch(/^[0-9a-f-]{36}$/);
    expect(sink.pending).toBe(0);
  });
  it('reintenta ante fallos conservando el mismo eventId y no rompe', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValue({ ok: true, status: 200 });
    const sink = new HttpAuditEventSink(cfg(), fetchMock);
    sink.emit(evt);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await sink.flush();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const ids = fetchMock.mock.calls.map(
      (c) =>
        (JSON.parse((c[1] as { body: string }).body) as { events: Array<{ eventId: string }> })
          .events[0]?.eventId,
    );
    expect(ids[0]).toBe(ids[1]);
    expect(sink.pending).toBe(0);
  });
  it('descarta tras MAX_ATTEMPTS y acota la cola', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 500 });
    const sink = new HttpAuditEventSink(cfg(), fetchMock);
    sink.emit(evt);
    for (let i = 0; i < MAX_ATTEMPTS + 2; i += 1) await sink.flush();
    expect(sink.pending).toBe(0);
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(MAX_ATTEMPTS + 1);
    const blocked = new HttpAuditEventSink(cfg({ AUDIT_EVENTS_INGEST_URL: '' }), fetchMock);
    for (let i = 0; i < MAX_QUEUE + 5; i += 1) blocked.emit(evt);
    expect(blocked.pending).toBe(MAX_QUEUE);
  });
  it('el sink Noop no hace nada y el ciclo de vida limpia el timer', async () => {
    expect(new NoopAuditEventSink().emit()).toBeUndefined();
    const sink = new HttpAuditEventSink(
      cfg(),
      vi.fn().mockResolvedValue({ ok: true, status: 200 }),
    );
    sink.onModuleInit();
    await sink.onModuleDestroy();
  });
});

describe('PERMISSION_DENIED desde PermissionsGuard', () => {
  const session = { userId: 'u1', permissions: ['crm:contacts.read'] } as never;
  const run = (
    sink: { emit: (e: never) => void } | undefined,
    perms: string[] = ['crm:contacts.write'],
  ) => {
    class C {
      handler(): void {
        /* h */
      }
    }
    RequirePermissions(...perms)(
      C.prototype,
      'handler',
      Object.getOwnPropertyDescriptor(C.prototype, 'handler') as never,
    );
    const guard = new PermissionsGuard(new Reflector(), sink);
    const ctx = contextFor(
      {
        method: 'DELETE',
        url: '/api/crm/v1/contacts/1?x=1',
        headers: { 'user-agent': 'Chrome/1 Windows' },
        session,
        requestId: 'req-12345678',
      } as never,
      C.prototype.handler,
    );
    return () => guard.canActivate(ctx);
  };
  it('emite el evento con recurso, módulo y traza y responde 403', () => {
    const emit = vi.fn();
    expect(run({ emit })).toThrow(ForbiddenException);
    expect(emit).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'PERMISSION_DENIED',
        outcome: 'denied',
        actor: 'user:u1',
        module: 'crm',
        traceId: 'req-12345678',
        resource: 'DELETE /api/crm/v1/contacts/1',
        userAgent: 'Chrome / Windows',
        detail: {
          resource: 'DELETE /api/crm/v1/contacts/1',
          required: 'crm:contacts.write',
          mode: 'any',
        },
      }),
    );
  });
  it('un sink que falla no cambia la respuesta y sin sink funciona igual', () => {
    expect(
      run({
        emit: () => {
          throw new Error('x');
        },
      }),
    ).toThrow(ForbiddenException);
    expect(run(undefined)).toThrow(ForbiddenException);
  });
  it('no emite si el acceso está permitido', () => {
    const emit = vi.fn();
    expect(run({ emit }, ['crm:contacts.read'])()).toBe(true);
    expect(emit).not.toHaveBeenCalled();
  });
});

describe('DataAuditModule', () => {
  const client = {
    $queryRawUnsafe: vi.fn(),
    $transaction: vi.fn(),
  } as unknown as TransactionalClient;
  it('exige client o clientToken', () => {
    expect(() => DataAuditModule.forRoot({})).toThrow('client');
  });
  it('apagado: sin controller ni interceptor ni relay; el sink es Noop', () => {
    const m = DataAuditModule.forRoot({
      client,
      config: dataAuditConfigFromEnv({ DATA_AUDIT_ENABLED: 'false' }),
    });
    expect(m.controllers).toEqual([]);
    expect(
      JSON.stringify(
        (m.providers ?? []).map((p) => (p as { provide?: unknown }).provide?.toString()),
      ),
    ).not.toContain('APP_INTERCEPTOR');
  });
  it('encendido: controller e interceptor; relay y eventos solo con URL', () => {
    const plain = DataAuditModule.forRoot({
      client,
      config: dataAuditConfigFromEnv({ DATA_AUDIT_ENABLED: 'true' }),
    });
    expect(plain.controllers).toHaveLength(1);
    const full = DataAuditModule.forRoot({
      client,
      config: dataAuditConfigFromEnv({
        DATA_AUDIT_ENABLED: 'true',
        DATA_AUDIT_RELAY_ENABLED: 'true',
        DATA_AUDIT_RELAY_URL: 'http://a/b',
        AUDIT_EVENTS_ENABLED: 'true',
        AUDIT_EVENTS_INGEST_URL: 'http://a/e',
      }),
    });
    expect((full.providers ?? []).length).toBe((plain.providers ?? []).length + 1);
    expect(
      DataAuditModule.forRoot({
        client,
        endpoints: false,
        config: dataAuditConfigFromEnv({ DATA_AUDIT_ENABLED: 'true' }),
      }).controllers,
    ).toEqual([]);
  });
  it('acepta clientToken', () => {
    const m = DataAuditModule.forRoot({
      clientToken: 'PRISMA',
      config: dataAuditConfigFromEnv({ DATA_AUDIT_ENABLED: 'true' }),
    });
    expect(JSON.stringify(m.providers)).toContain('PRISMA');
  });
});

describe('generador de migración', () => {
  it('es determinista, completo y termina con el sync', () => {
    const sql = buildAuditMigrationSql({
      tables: [{ name: 'contact', pk: ['tenant_id', 'id'], volatile: ['last_seen_at'] }],
      redactions: [{ table: 'contact', column: 'notes' }],
    });
    expect(sql).toBe(
      buildAuditMigrationSql({
        tables: [{ name: 'contact', pk: ['tenant_id', 'id'], volatile: ['last_seen_at'] }],
        redactions: [{ table: 'contact', column: 'notes' }],
      }),
    );
    for (const part of [
      'fn_knx_data_audit()',
      'fn_knx_data_audit_sync()',
      'fn_knx_data_audit_verify',
      'data_audit_log_no_truncate',
      'data_audit_redaction',
      'data_audit_table',
      "('contact', ARRAY['tenant_id', 'id']::TEXT[], ARRAY['last_seen_at']::TEXT[])",
      "('contact', 'notes')",
    ]) {
      expect(sql).toContain(part);
    }
    expect(sql.trimEnd().endsWith('SELECT fn_knx_data_audit_sync();')).toBe(true);
  });
  it('sin base solo agrega tablas', () => {
    const sql = buildAuditMigrationSql({ tables: [{ name: 'deal' }], includeBase: false });
    expect(sql).not.toContain('CREATE TABLE');
    expect(sql).toContain("('deal', NULL, '{}'::TEXT[])");
  });
  it('rechaza identificadores peligrosos y listas vacías', () => {
    expect(() => buildAuditMigrationSql({ tables: [] })).toThrow();
    expect(() => buildAuditMigrationSql({ tables: [{ name: "x'; DROP TABLE y;--" }] })).toThrow(
      'inválido',
    );
    expect(() => buildAuditMigrationSql({ tables: [{ name: 'a', pk: ['b c'] }] })).toThrow(
      'inválido',
    );
    expect(() =>
      buildAuditMigrationSql({
        tables: [{ name: 'a' }],
        redactions: [{ table: 'a', column: "x'" }],
      }),
    ).toThrow('inválido');
  });
  it('detecta una base previa', () => {
    expect(hasAuditBase(['SELECT 1'])).toBe(false);
    expect(hasAuditBase(['SELECT 1', buildAuditMigrationSql({ tables: [{ name: 'a' }] })])).toBe(
      true,
    );
  });
});

describe('CLI knx-audit', () => {
  it('parsea flags', () => {
    expect(parseCliArgs(['migration', '--tables', 'a,b', '--stdout']).flags.get('stdout')).toBe(
      true,
    );
    expect(() => parseCliArgs(['migration', 'suelto'])).toThrow('inesperado');
    expect(() => tablesFromFlags(new Map())).toThrow('--tables');
    expect(
      tablesFromFlags(
        new Map<string, string | true>([
          ['tables', 'a,b'],
          ['pk', 'b=x+y'],
          ['volatile', 'a=v'],
        ]),
      ),
    ).toEqual([
      { name: 'a', pk: undefined, volatile: ['v'] },
      { name: 'b', pk: ['x', 'y'], volatile: undefined },
    ]);
  });
  it('escribe la migración completa y luego solo tablas', () => {
    const dir = mkdtempSync(join(tmpdir(), 'knx-audit-'));
    const first = runCli(
      ['migration', '--tables', 'contact', '--dir', dir, '--redact', 'contact.notes'],
      new Date('2026-12-13T10:20:30Z'),
    );
    expect(first).toContain('20261213102030_data_audit');
    const [m1] = readdirSync(dir);
    expect(readFileSync(join(dir, m1 as string, 'migration.sql'), 'utf8')).toContain(
      'CREATE TABLE IF NOT EXISTS "data_audit_log"',
    );
    runCli(['migration', '--tables', 'deal', '--dir', dir], new Date('2026-12-14T10:20:30Z'));
    const second = readdirSync(dir).find((e) => e.endsWith('data_audit_tables')) as string;
    const sql = readFileSync(join(dir, second, 'migration.sql'), 'utf8');
    expect(sql).not.toContain('CREATE TABLE');
    expect(sql).toContain("'deal'");
  });
  it('--stdout, fields, ayuda y errores', () => {
    expect(runCli(['migration', '--tables', 'a', '--stdout', '--base'])).toContain(
      'fn_knx_data_audit_sync',
    );
    expect(runCli(['migration', '--tables', 'a', '--stdout', '--no-base'])).not.toContain(
      'CREATE TABLE',
    );
    expect(runCli(['fields'])).toContain('audVersion');
    expect(runCli(['nada'])).toContain('Uso:');
    expect(() =>
      runCli([
        'migration',
        '--tables',
        'a',
        '--name',
        'MAL NOMBRE',
        '--dir',
        mkdtempSync(join(tmpdir(), 'k-')),
      ]),
    ).toThrow('--name');
    expect(() =>
      runCli(['migration', '--tables', 'a', '--redact', 'sinpunto', '--stdout']),
    ).toThrow('--redact');
    expect(() =>
      tablesFromFlags(
        new Map<string, string | true>([
          ['tables', 'a'],
          ['pk', 'a'],
        ]),
      ),
    ).toThrow('Formato');
  });
  it('un directorio con migraciones previas sin base se detecta (mkdir + archivos ajenos)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'knx-audit-'));
    mkdirSync(join(dir, '20260101000000_init'));
    writeFileSync(join(dir, '20260101000000_init', 'migration.sql'), 'SELECT 1;');
    writeFileSync(join(dir, 'migration_lock.toml'), 'x');
    expect(
      runCli(['migration', '--tables', 'a', '--dir', dir], new Date('2026-12-13T10:20:30Z')),
    ).toContain('completa');
  });
});
