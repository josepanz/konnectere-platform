import { describe, expect, it } from 'vitest';
import { parseRemoteRegistry } from './registry.js';

describe('remote registry', () => {
  it('acepta un registro válido', () => {
    const parsed = parseRemoteRegistry([
      { id: 'crm', url: 'https://cdn.example.com/crm/remoteEntry.js', enabled: true },
    ]);
    expect(parsed).toHaveLength(1);
  });
  it('rechaza ids duplicados, urls y ids inválidos', () => {
    const entry = { id: 'crm', url: 'https://x.example.com/e.js', enabled: true };
    expect(() => parseRemoteRegistry([entry, entry])).toThrow(/duplicado/);
    expect(() => parseRemoteRegistry([{ ...entry, url: 'no-url' }])).toThrow();
    expect(() => parseRemoteRegistry([{ ...entry, id: 'CRM' }])).toThrow();
  });
});
