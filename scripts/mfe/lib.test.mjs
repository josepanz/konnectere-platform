import { describe, expect, it } from 'vitest';
import {
  aliasPackage,
  channelForBranch,
  decideMode,
  parseKeywords,
  planBump,
  planNotify,
  replaceDependency,
  targetForChannel,
} from './lib.mjs';

const CRM_WEB = '@josepanz/konnectere-crm-web';
const CRM_ALIAS = '@konnectere/crm-web';
const AUTO_MERGE = 'auto-merge';
const TAG_AUTO_MERGE = '[auto-merge]';

describe('parseKeywords', () => {
  it('detecta palabras clave sin distinguir mayúsculas', () => {
    expect(parseKeywords('feat: x [AUTO-MERGE]')).toEqual({
      autoMerge: true,
      mr: false,
      skip: false,
    });
    expect(parseKeywords('[Mr]').mr).toBe(true);
    expect(parseKeywords('[PR]').mr).toBe(true);
    expect(parseKeywords('[No-Install]').skip).toBe(true);
    expect(parseKeywords('[skip]').skip).toBe(true);
  });
  it('no confunde con texto sin corchetes', () => {
    expect(parseKeywords('auto-merge mr skip')).toEqual({
      autoMerge: false,
      mr: false,
      skip: false,
    });
    expect(parseKeywords(undefined)).toEqual({ autoMerge: false, mr: false, skip: false });
  });
});

describe('decideMode', () => {
  it('sin palabra clave no hace nada', () => {
    expect(decideMode(['feat: algo', 'cuerpo'], 'beta').mode).toBe('none');
  });
  it('busca en título, descripción y todos los commits', () => {
    expect(decideMode(['titulo', 'desc', 'commit 1', 'commit 2 [mr]'], 'beta').mode).toBe('mr');
    expect(decideMode(['titulo', 'desc [auto-merge]'], 'next').mode).toBe(AUTO_MERGE);
  });
  it('[skip] gana sobre todo lo demás', () => {
    expect(decideMode([TAG_AUTO_MERGE, '[mr]', 'fix [skip]'], 'beta').mode).toBe('skip');
    expect(decideMode(['[no-install] [auto-merge]'], 'next').mode).toBe('skip');
  });
  it('auto-merge se degrada a mr en latest', () => {
    const d = decideMode([TAG_AUTO_MERGE], 'latest');
    expect(d.mode).toBe('mr');
    expect(d.degraded).toBe(true);
  });
  it('si hay mr y auto-merge gana mr', () => {
    expect(decideMode([TAG_AUTO_MERGE, '[mr]'], 'beta').mode).toBe('mr');
  });
});

describe('mapeo canal/rama', () => {
  it('rama -> canal -> destino', () => {
    expect(channelForBranch('develop')).toBe('beta');
    expect(channelForBranch('qa')).toBe('next');
    expect(channelForBranch('master')).toBe('latest');
    expect(channelForBranch('feature/x')).toBeUndefined();
    expect(targetForChannel('beta')).toBe('develop');
    expect(targetForChannel('next')).toBe('qa');
    expect(targetForChannel('latest')).toBe('master');
  });
});

describe('planNotify', () => {
  const base = {
    branch: 'develop',
    pkg: CRM_WEB,
    version: '1.2.0-beta.1',
    released: true,
  };
  it('despacha con el payload esperado', () => {
    expect(planNotify({ ...base, texts: ['x [auto-merge]'] })).toMatchObject({
      action: 'dispatch',
      payload: {
        package: CRM_WEB,
        version: '1.2.0-beta.1',
        channel: 'beta',
        mode: AUTO_MERGE,
      },
    });
  });
  it('no hace nada sin release, sin palabra o en ramas no largas', () => {
    expect(planNotify({ ...base, released: false, texts: ['[mr]'] }).action).toBe('none');
    expect(planNotify({ ...base, texts: ['nada'] }).action).toBe('none');
    expect(planNotify({ ...base, branch: 'feature/a', texts: ['[mr]'] }).action).toBe('none');
  });
  it('en master degrada auto-merge', () => {
    const p = planNotify({ ...base, branch: 'master', version: '1.2.0', texts: [TAG_AUTO_MERGE] });
    expect(p.payload).toMatchObject({ channel: 'latest', mode: 'mr' });
  });
  it('MFE_MODE forzado manda sobre el texto', () => {
    expect(planNotify({ ...base, texts: [], forcedMode: 'mr' }).payload.mode).toBe('mr');
    expect(planNotify({ ...base, texts: ['[mr]'], forcedMode: 'skip' }).action).toBe('none');
  });
});

describe('planBump', () => {
  it('calcula alias, destino y rama', () => {
    const plan = planBump({
      package: CRM_WEB,
      version: '1.2.0-next.3',
      channel: 'next',
      mode: AUTO_MERGE,
    });
    expect(plan).toMatchObject({
      alias: CRM_ALIAS,
      spec: 'npm:@josepanz/konnectere-crm-web@1.2.0-next.3',
      target: 'qa',
      mode: AUTO_MERGE,
      branch: 'mfe/crm-web-1.2.0-next.3',
      title: 'chore(mfe): @josepanz/konnectere-crm-web 1.2.0-next.3',
    });
  });
  it('master nunca auto-mergea', () => {
    expect(
      planBump({
        package: CRM_WEB,
        version: '1.0.0',
        channel: 'latest',
        mode: AUTO_MERGE,
      }).mode,
    ).toBe('mr');
  });
  it('rechaza entradas inválidas', () => {
    expect(() => planBump({ package: 'otro', version: '1.0.0', channel: 'beta' })).toThrow(
      /paquete/,
    );
    expect(() => planBump({ package: CRM_WEB, version: 'x', channel: 'beta' })).toThrow(/versión/);
    expect(() => planBump({ package: CRM_WEB, version: '1.0.0', channel: 'rc' })).toThrow(/canal/);
  });
});

describe('replaceDependency', () => {
  const src =
    '{\n  "dependencies": {\n    "@konnectere/crm-web": "npm:@josepanz/konnectere-crm-web@^1.0.0",\n    "react": "19.3.0"\n  }\n}\n';
  it('reemplaza sólo la línea del alias', () => {
    const r = replaceDependency(src, CRM_ALIAS, 'npm:@josepanz/konnectere-crm-web@1.2.0');
    expect(r.found).toBe(true);
    expect(r.previous).toBe('npm:@josepanz/konnectere-crm-web@^1.0.0');
    expect(r.text).toContain('"@konnectere/crm-web": "npm:@josepanz/konnectere-crm-web@1.2.0"');
    expect(r.text).toContain('"react": "19.3.0"');
  });
  it('informa si el MFE no está registrado', () => {
    expect(replaceDependency(src, '@konnectere/other-web', 'x').found).toBe(false);
  });
});

describe('aliasPackage', () => {
  it('extrae el paquete de un alias npm con scope', () => {
    expect(aliasPackage('npm:@josepanz/konnectere-crm-web@1.2.3-beta.1')).toBe(
      '@josepanz/konnectere-crm-web',
    );
  });
  it('devuelve undefined si no tiene forma de alias con scope y versión', () => {
    for (const spec of [
      '^1.0.0',
      'npm:sin-scope@1.0.0',
      'npm:@scope/nombre',
      'npm:@/x@1',
      undefined,
    ]) {
      expect(aliasPackage(spec)).toBeUndefined();
    }
  });
});
