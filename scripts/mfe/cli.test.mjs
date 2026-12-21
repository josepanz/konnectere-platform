import { describe, expect, it, vi } from 'vitest';
import {
  add,
  addSource,
  addToRegistry,
  channelForBranch,
  channelOfVersion,
  list,
  names,
  parseArgs,
  pickVersion,
  registeredAliases,
  remove,
  removeFromRegistry,
  removeSource,
  syncChannel,
  upsertRemote,
} from './cli.mjs';

const REGISTRY = `import type { KonnectereModule } from '@konnectere/contracts';
import { authModule } from '@/auth';
// mfe:imports:start
// mfe:imports:end

export const registeredModules: readonly KonnectereModule[] = [
  authModule,
  // mfe:modules:start
  // mfe:modules:end
];
`;
const CSS = `@source '../node_modules/@konnectere/ui/dist';
/* mfe:sources:start */
/* mfe:sources:end */
`;
const crm = names('crm');

/** Dependencias falsas con un "disco" en memoria. */
function fakeDeps({ files = {}, tags = {}, branch = 'develop', installed = {} } = {}) {
  const fs = {
    'src/modules/registry.ts': REGISTRY,
    'src/app.css': CSS,
    'package.json': JSON.stringify({ dependencies: {}, devDependencies: {} }),
    ...files,
  };
  return {
    fs,
    read: (p) => {
      if (!(p in fs)) throw new Error(`no existe ${p}`);
      return fs[p];
    },
    write: (p, text) => {
      fs[p] = text;
    },
    log: vi.fn(),
    branch: () => branch,
    distTags: (pkg) => {
      if (!tags[pkg]) throw new Error(`sin tags para ${pkg}`);
      return tags[pkg];
    },
    installed: (alias) => installed[alias],
    pnpm: vi.fn((args) => {
      // Simula `pnpm add --save-exact alias@npm:pkg@v`: actualiza package.json.
      if (args[0] !== 'add') return;
      const pkg = JSON.parse(fs['package.json']);
      for (const spec of args.slice(2)) {
        const i = spec.indexOf('@npm:', 1);
        pkg.dependencies[spec.slice(0, i)] = spec.slice(i + 1);
      }
      fs['package.json'] = JSON.stringify(pkg);
    }),
  };
}

describe('names', () => {
  it('deriva paquete, alias y export', () => {
    expect(names('crm')).toEqual({
      id: 'crm',
      pkg: '@josepanz/konnectere-crm-web',
      alias: '@konnectere/crm-web',
      exportName: 'crmModule',
    });
    expect(names('admin-web').id).toBe('admin');
    expect(names('user-docs').exportName).toBe('userDocsModule');
  });
  it('rechaza ids inválidos', () => {
    expect(() => names('../x')).toThrow(/inválido/);
    expect(() => names('')).toThrow(/inválido/);
  });
});

describe('canales', () => {
  it('infiere el canal de la rama', () => {
    expect(channelForBranch('develop')).toBe('beta');
    expect(channelForBranch('qa')).toBe('next');
    expect(channelForBranch('master')).toBe('latest');
    expect(channelForBranch('feature/x')).toBe('beta');
  });
  it('deduce el canal de una versión', () => {
    expect(channelOfVersion('1.0.0')).toBe('latest');
    expect(channelOfVersion('1.0.1-beta.3')).toBe('beta');
    expect(channelOfVersion('1.0.1-next.1')).toBe('next');
    expect(channelOfVersion(undefined)).toBe('?');
  });
  it('cae a latest cuando falta el dist-tag', () => {
    expect(pickVersion({ latest: '1.0.0' }, 'beta')).toEqual({
      version: '1.0.0',
      channel: 'latest',
      fallback: true,
    });
    expect(pickVersion({ latest: '1.0.0', beta: '1.1.0-beta.1' }, 'beta').fallback).toBe(false);
    expect(() => pickVersion({}, 'beta')).toThrow(/dist-tag/);
  });
  it('elige la más nueva por semver entre el canal y los más estables', () => {
    const tags = { beta: '1.0.4-beta.3', next: '1.0.4-next.1', latest: '1.0.4' };
    expect(pickVersion(tags, 'next')).toEqual({
      version: '1.0.4',
      channel: 'latest',
      fallback: true,
    });
    expect(pickVersion(tags, 'beta')).toEqual({
      version: '1.0.4',
      channel: 'latest',
      fallback: true,
    });
    expect(pickVersion(tags, 'latest')).toEqual({
      version: '1.0.4',
      channel: 'latest',
      fallback: false,
    });
    const ahead = { beta: '1.1.0-beta.1', next: '1.0.5-next.2', latest: '1.0.4' };
    expect(pickVersion(ahead, 'beta')).toEqual({
      version: '1.1.0-beta.1',
      channel: 'beta',
      fallback: false,
    });
    expect(pickVersion(ahead, 'next')).toEqual({
      version: '1.0.5-next.2',
      channel: 'next',
      fallback: false,
    });
    expect(
      pickVersion({ beta: '1.0.5-beta.1', next: '1.0.5-next.1', latest: '1.0.4' }, 'beta').channel,
    ).toBe('next');
  });
});

describe('edición entre marcadores', () => {
  it('agrega import y registro, e idempotente', () => {
    const once = addToRegistry(REGISTRY, crm);
    expect(once).toContain("import { crmModule } from '@konnectere/crm-web';");
    expect(once).toMatch(/\/\/ mfe:modules:start\n {2}crmModule,\n {2}\/\/ mfe:modules:end/);
    expect(addToRegistry(once, crm)).toBe(once);
  });
  it('mantiene el orden de alta y la indentación', () => {
    const two = addToRegistry(addToRegistry(REGISTRY, names('admin')), crm);
    expect(two).toMatch(/adminModule,\n {2}crmModule,\n {2}\/\/ mfe:modules:end/);
    expect(registeredAliases(two)).toEqual(['@konnectere/admin-web', '@konnectere/crm-web']);
  });
  it('quita lo agregado y vuelve al original', () => {
    expect(removeFromRegistry(addToRegistry(REGISTRY, crm), crm)).toBe(REGISTRY);
  });
  it('falla sin marcadores', () => {
    expect(() => addToRegistry('export const x = 1;', crm)).toThrow(/marcadores/);
  });
  it('remove también falla sin marcadores', () => {
    expect(() => removeFromRegistry('export const x = 1;', crm)).toThrow(/marcadores/);
    expect(() => removeSource('/* sin marcadores */', crm.alias)).toThrow(/marcadores/);
  });
  it('agrega y quita el @source del CSS', () => {
    const once = addSource(CSS, crm.alias);
    expect(once).toContain("@source '../node_modules/@konnectere/crm-web/dist';");
    expect(addSource(once, crm.alias)).toBe(once);
    expect(removeSource(once, crm.alias)).toBe(CSS);
  });
});

describe('remotes.json', () => {
  it('agrega y actualiza por id', () => {
    const one = upsertRemote([], { id: 'crm', url: 'https://a/remoteEntry.js' });
    expect(one).toEqual([{ id: 'crm', url: 'https://a/remoteEntry.js', enabled: true }]);
    const two = upsertRemote(one, { id: 'crm', url: 'https://b/remoteEntry.js' });
    expect(two).toHaveLength(1);
    expect(two[0].url).toBe('https://b/remoteEntry.js');
  });
});

describe('parseArgs', () => {
  it('separa comando, posicionales y flags', () => {
    expect(parseArgs(['add', 'crm', '--channel', 'beta', '--offline'])).toEqual({
      command: 'add',
      positional: ['crm'],
      flags: { channel: 'beta', offline: true },
    });
  });
});

describe('mfe:add', () => {
  const tags = { '@josepanz/konnectere-crm-web': { latest: '1.0.0', beta: '1.1.0-beta.2' } };

  it('instala la versión exacta del canal inferido de la rama y registra', () => {
    const deps = fakeDeps({ tags, branch: 'develop' });
    add(deps, ['crm'], {});
    expect(deps.pnpm).toHaveBeenCalledWith([
      'add',
      '--save-exact',
      '@konnectere/crm-web@npm:@josepanz/konnectere-crm-web@1.1.0-beta.2',
    ]);
    expect(deps.fs['src/modules/registry.ts']).toContain('crmModule');
    expect(deps.fs['src/app.css']).toContain('konnectere/crm-web/dist');
  });
  it('--channel pisa la rama y cae a latest si no hay dist-tag', () => {
    const deps = fakeDeps({ tags, branch: 'develop' });
    add(deps, ['crm'], { channel: 'next' });
    expect(deps.pnpm.mock.calls[0][0][2]).toMatch(/@1\.0\.0$/);
    expect(deps.log.mock.calls.flat().join('\n')).toMatch(
      /'next' no existe o está detrás de 'latest'/,
    );
  });
  it('es idempotente (segunda corrida no duplica nada)', () => {
    const deps = fakeDeps({ tags, branch: 'master' });
    add(deps, ['crm'], {});
    const snapshot = { ...deps.fs };
    add(deps, ['crm'], {});
    expect(deps.fs).toEqual(snapshot);
  });
  it('rechaza un canal inválido', () => {
    expect(() => add(fakeDeps({ tags }), ['crm'], { channel: 'rc' })).toThrow(/canal inválido/);
  });
  it('modo remote edita el remotes.json del ambiente sin instalar', () => {
    const deps = fakeDeps({ files: { 'k8s/overlays/qa/remotes.json': '[]' } });
    add(deps, ['crm'], {
      mode: 'remote',
      url: 'https://cdn.example.com/crm/remoteEntry.js',
      env: 'qa',
    });
    expect(JSON.parse(deps.fs['k8s/overlays/qa/remotes.json'])).toEqual([
      { id: 'crm', url: 'https://cdn.example.com/crm/remoteEntry.js', enabled: true },
    ]);
    expect(deps.pnpm).not.toHaveBeenCalled();
  });
  it('modo remote valida url y ambiente', () => {
    const deps = fakeDeps();
    expect(() => add(deps, ['crm'], { mode: 'remote', env: 'qa' })).toThrow(/--url/);
    expect(() => add(deps, ['crm'], { mode: 'remote', url: 'ftp://x', env: 'qa' })).toThrow(/http/);
    expect(() => add(deps, ['crm'], { mode: 'remote', url: 'https://x' })).toThrow(/--env/);
  });
});

describe('mfe:remove', () => {
  it('deshace el alta de build', () => {
    const deps = fakeDeps({ tags: { '@josepanz/konnectere-crm-web': { latest: '1.0.0' } } });
    add(deps, ['crm'], { channel: 'latest' });
    remove(deps, ['crm'], {});
    expect(deps.fs['src/modules/registry.ts']).toBe(REGISTRY);
    expect(deps.fs['src/app.css']).toBe(CSS);
    expect(deps.pnpm).toHaveBeenLastCalledWith(['remove', '@konnectere/crm-web']);
  });
  it('quita un remote', () => {
    const deps = fakeDeps({
      files: { 'k8s/overlays/qa/remotes.json': '[{"id":"crm","url":"https://x","enabled":true}]' },
    });
    remove(deps, ['crm'], { mode: 'remote', env: 'qa' });
    expect(JSON.parse(deps.fs['k8s/overlays/qa/remotes.json'])).toEqual([]);
  });
});

describe('mfe:list y mfe:sync-channel', () => {
  const tags = {
    '@josepanz/konnectere-crm-web': { latest: '1.0.0', beta: '1.1.0-beta.2', next: '1.0.5-next.1' },
    '@josepanz/konnectere-admin-web': { latest: '1.0.0' },
  };
  const setup = () => {
    const deps = fakeDeps({ tags, branch: 'master' });
    add(deps, ['crm'], {});
    add(deps, ['admin'], {});
    deps.installed = (alias) =>
      ({ '@konnectere/crm-web': '1.0.0', '@konnectere/admin-web': '1.0.0' })[alias];
    return deps;
  };

  it('list marca el atraso respecto del dist-tag del canal', () => {
    const deps = setup();
    deps.distTags = (pkg) => (pkg.includes('crm') ? { latest: '1.0.1' } : { latest: '1.0.0' });
    deps.log.mockClear();
    list(deps, {});
    const out = deps.log.mock.calls.flat().join('\n');
    expect(out).toMatch(/crm-web\s+1\.0\.0\s+latest\s+ATRASADO \(1\.0\.1\)/);
    expect(out).toMatch(/admin-web\s+1\.0\.0\s+latest\s+al día/);
  });
  it('list --offline no consulta el registro', () => {
    const deps = setup();
    deps.distTags = () => {
      throw new Error('no debería consultar');
    };
    expect(() => list(deps, { offline: true })).not.toThrow();
  });
  it('sync-channel reinstala todos a la versión del canal, con latest de respaldo', () => {
    const deps = setup();
    deps.pnpm.mockClear();
    syncChannel(deps, ['beta']);
    expect(deps.pnpm).toHaveBeenCalledTimes(1);
    expect(deps.pnpm.mock.calls[0][0]).toEqual([
      'add',
      '--save-exact',
      '@konnectere/crm-web@npm:@josepanz/konnectere-crm-web@1.1.0-beta.2',
    ]);
    // admin no tiene beta y ya está en latest 1.0.0: no se reinstala.
    expect(deps.log.mock.calls.flat().join('\n')).toMatch(/admin-web.*latest|ya está en 1\.0\.0/s);
  });
  it('sync-channel sin cambios no instala', () => {
    const deps = setup();
    deps.pnpm.mockClear();
    syncChannel(deps, ['latest']);
    expect(deps.pnpm).not.toHaveBeenCalled();
  });
  it('sync-channel rechaza un canal desconocido', () => {
    expect(() => syncChannel(setup(), ['rc'])).toThrow(/uso/);
  });
});

describe('mfe:sync-channel por semver', () => {
  it('sync-channel beta toma next si es más nuevo que beta y latest', () => {
    const deps = fakeDeps({
      tags: {
        '@josepanz/konnectere-crm-web': {
          latest: '1.0.0',
          beta: '1.0.1-beta.1',
          next: '1.2.0-next.3',
        },
      },
      branch: 'qa',
    });
    add(deps, ['crm'], { channel: 'next' });
    expect(deps.fs['package.json']).toBeDefined();
    deps.read = (p) =>
      p === 'package.json'
        ? JSON.stringify({
            dependencies: {
              '@konnectere/crm-web': 'npm:@josepanz/konnectere-crm-web@1.2.0-next.3',
            },
          })
        : deps.fs[p];
    deps.pnpm.mockClear();
    syncChannel(deps, ['beta']);
    expect(deps.pnpm).not.toHaveBeenCalled();
  });
  it('sync-channel next no baja a un next más viejo que latest', () => {
    const deps = fakeDeps({
      tags: {
        '@josepanz/konnectere-crm-web': { latest: '1.0.4', next: '1.0.4-next.1' },
      },
      branch: 'qa',
    });
    add(deps, ['crm'], { channel: 'next' });
    deps.read = (p) =>
      p === 'package.json'
        ? JSON.stringify({
            dependencies: {
              '@konnectere/crm-web': 'npm:@josepanz/konnectere-crm-web@1.0.3',
            },
          })
        : deps.fs[p];
    deps.pnpm.mockClear();
    syncChannel(deps, ['next']);
    expect(deps.pnpm.mock.calls[0][0]).toEqual([
      'add',
      '--save-exact',
      '@konnectere/crm-web@npm:@josepanz/konnectere-crm-web@1.0.4',
    ]);
  });
});
