import { describe, expect, it } from 'vitest';
import { resolveConfig } from '../mfe/config.mjs';
import {
  addDevProxy,
  addIngressPath,
  devPortOf,
  nextDevPort,
  registerWeb,
  wireShell,
} from './shell-wiring.mjs';

const VITE = `  const proxy = {
    '/api/auth': target('DEV_PROXY_AUTH', 3001),
    '/api/admin': target('DEV_PROXY_ADMIN', 3002),
    '/api/content': target('DEV_PROXY_CONTENT', 3004),
  };
`;
const INGRESS = `      paths:
          - path: /api/auth
            pathType: Prefix
            backend: { service: { name: acme-auth-bff, port: { number: 80 } } }
          - path: /
            pathType: Prefix
            backend: { service: { name: acme-shell, port: { number: 80 } } }
`;
const REGISTRY = `// mfe:imports:start
import { adminModule } from '@acme/admin-web';
// mfe:imports:end
export const registeredModules = [
  // mfe:modules:start
  adminModule,
  // mfe:modules:end
];
`;
const CSS = `/* mfe:sources:start */
@source '../node_modules/@acme/admin-web/dist';
/* mfe:sources:end */
`;
const PKG = `${JSON.stringify({ name: 'acme-shell', dependencies: { react: '19.0.0' } }, null, 2)}\n`;
const config = resolveConfig({
  name: 'acme',
  displayName: 'Acme',
  scope: '@acme',
  owner: 'acme-org',
  packagePrefix: 'acme-',
  aliasScope: '@acme',
  registry: 'npm.pkg.github.com',
  imageRegistry: 'ghcr.io/acme-org',
});

describe('cableado del shell', () => {
  it('proxy de Vite: siguiente puerto libre, entrada nueva e idempotencia', () => {
    expect(nextDevPort(VITE)).toBe(3005);
    expect(nextDevPort('')).toBe(3005);
    const once = addDevProxy(VITE, 'orders', 3005);
    expect(once).toContain("    '/api/orders': target('DEV_PROXY_ORDERS', 3005),\n  };");
    expect(devPortOf(once, 'orders')).toBe(3005);
    expect(nextDevPort(once)).toBe(3006);
    expect(addDevProxy(once, 'orders', 3010)).toBe(once);
  });
  it('Ingress: la ruta /api/<id> va antes de la del shell, una sola vez', () => {
    const once = addIngressPath(INGRESS, 'orders', 'acme-orders-bff');
    expect(once).toMatch(
      /- path: \/api\/orders\n\s+pathType: Prefix\n\s+backend: \{ service: \{ name: acme-orders-bff, port: \{ number: 80 \} \} \}\n\s+- path: \/\n/,
    );
    expect(addIngressPath(once, 'orders', 'acme-orders-bff')).toBe(once);
  });
  it('MFE nuevo: import, manifest, @source y dependencia por alias a la versión inicial', () => {
    const out = registerWeb(
      { 'src/modules/registry.ts': REGISTRY, 'src/app.css': CSS, 'package.json': PKG },
      'orders',
      config,
    );
    expect(out['src/modules/registry.ts']).toContain(
      "import { ordersModule } from '@acme/orders-web';",
    );
    expect(out['src/modules/registry.ts']).toContain('  ordersModule,');
    expect(out['src/app.css']).toContain("@source '../node_modules/@acme/orders-web/dist';");
    expect(JSON.parse(out['package.json']).dependencies['@acme/orders-web']).toBe(
      'npm:@acme/acme-orders-web@0.1.0',
    );
  });
  it('wireShell devuelve solo lo que cambió y los puertos asignados', () => {
    const files = {
      'vite.config.ts': VITE,
      'k8s/ingress/ingress.yaml': INGRESS,
      'src/app.css': CSS,
    };
    const first = wireShell(files, {
      bffs: [{ id: 'orders' }, { id: 'billing', port: 3007 }],
      config,
    });
    expect(first.ports).toEqual({ orders: 3005, billing: 3007 });
    expect(Object.keys(first.files).sort()).toEqual(['k8s/ingress/ingress.yaml', 'vite.config.ts']);
    const again = wireShell({ ...files, ...first.files }, { bffs: [{ id: 'orders' }], config });
    expect(again).toEqual({ files: {}, ports: { orders: 3005 } });
  });
});
