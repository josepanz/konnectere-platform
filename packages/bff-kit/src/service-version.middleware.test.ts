import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  readPackageVersion,
  serviceVersionMiddleware,
  SERVICE_VERSION_HEADER,
} from './service-version.middleware.js';
import type { RequestLike } from './types.js';

const request: RequestLike = { method: 'GET', headers: {} };

describe('serviceVersionMiddleware', () => {
  it('agrega X-Service-Version con setHeader y continúa', () => {
    const response = { setHeader: vi.fn() };
    const next = vi.fn();
    serviceVersionMiddleware('1.4.2')(request, response, next);
    expect(response.setHeader).toHaveBeenCalledWith(SERVICE_VERSION_HEADER, '1.4.2');
    expect(next).toHaveBeenCalledOnce();
  });

  it('usa header() cuando no hay setHeader (Fastify)', () => {
    const response = { header: vi.fn() };
    serviceVersionMiddleware('2.0.0')(request, response, vi.fn());
    expect(response.header).toHaveBeenCalledWith('X-Service-Version', '2.0.0');
  });
});

describe('readPackageVersion', () => {
  it('lee la versión del package.json', () => {
    const dir = mkdtempSync(join(tmpdir(), 'knx-ver-'));
    const file = join(dir, 'package.json');
    writeFileSync(file, JSON.stringify({ name: 'x', version: '3.1.0' }));
    expect(readPackageVersion(file)).toBe('3.1.0');
  });

  it('devuelve unknown si falta o es inválido', () => {
    expect(readPackageVersion(join(tmpdir(), 'no-existe', 'package.json'))).toBe('unknown');
    const dir = mkdtempSync(join(tmpdir(), 'knx-ver-'));
    const file = join(dir, 'package.json');
    writeFileSync(file, '{"name":"x"}');
    expect(readPackageVersion(file)).toBe('unknown');
  });
});
