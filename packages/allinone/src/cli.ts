#!/usr/bin/env node
// Host allinone: `knx-allinone` (o `node dist/cli.js`). Configuración por variables de entorno (ver README del paquete).
import { allInOneConfigFromEnv } from './config.js';
import { createAllInOne } from './host.js';
import { loadModule } from './load.js';
import { createShellHandler } from './shell.js';

async function main(): Promise<void> {
  const config = allInOneConfigFromEnv();
  const modules = [];
  for (const spec of config.modules)
    modules.push(await loadModule(spec, { modulesDir: config.modulesDir }));
  let redis: unknown;
  if (config.sharedRedisUrl) {
    const { Redis } = await import('ioredis');
    redis = new Redis(config.sharedRedisUrl, { lazyConnect: false });
  }
  const host = await createAllInOne({
    modules,
    redis,
    ownsRedis: true,
    shell: config.shell ? createShellHandler(config.shell.dir, config.shell.env) : undefined,
    shutdownTimeoutMs: config.shutdownTimeoutMs,
    healthTimeoutMs: config.healthTimeoutMs,
  });
  await host.listen(config.port, config.host);
  let exiting = false;
  const stop = (signal: NodeJS.Signals): void => {
    if (exiting) return;
    exiting = true;
    void host.close().then(
      () => process.exit(0),
      (error: unknown) => {
        console.error(`allinone: error en el apagado (${signal}):`, error);
        process.exit(1);
      },
    );
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
