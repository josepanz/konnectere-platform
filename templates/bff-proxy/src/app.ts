import type { LoggerService } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AppModule, type AppModuleOptions } from './app.module.js';
import { loadConfig } from './config.js';
import { GLOBAL_PREFIX } from './constants.js';

export { AppModule, type AppModuleOptions } from './app.module.js';
export { GLOBAL_PREFIX } from './constants.js';

export interface CreateAppOptions extends AppModuleOptions {
  /** Silencia el logger de Nest (tests). */
  quiet?: boolean;
  /** Logger del host (allinone); por defecto el de Nest. */
  logger?: LoggerService;
  /** Adaptador HTTP; hoy solo `express`. */
  adapter?: 'express';
}

/**
 * Crea la aplicación sin escuchar un puerto. Opciones como las de los demás BFF: `env` (entorno aislado), `prefix`,
 * `redis` (cliente compartido), `logger` y `adapter`. Es el punto de entrada de `main.ts` y también del host `allinone`
 * (varios BFF en un proceso) y de los tests e2e: `const app = await createApp({ prefix: 'api/otro/v1' })`.
 */
export async function createApp(options: CreateAppOptions = {}): Promise<NestExpressApplication> {
  const { quiet, logger, adapter = 'express', ...moduleOptions } = options;
  if (adapter !== 'express') throw new Error(`Adaptador no soportado: ${String(adapter)}`);
  const prefix = moduleOptions.prefix ?? GLOBAL_PREFIX;
  const app = await NestFactory.create<NestExpressApplication>(
    AppModule.forRoot({ ...moduleOptions, prefix }),
    { ...(quiet ? { logger: false } : logger ? { logger } : {}), bodyParser: false },
  );
  app.disable('x-powered-by');
  if (loadConfig(moduleOptions.env).trustProxy) app.set('trust proxy', true);
  app.use(helmet());
  app.setGlobalPrefix(prefix);
  app.enableShutdownHooks();
  await app.init();
  return app;
}
