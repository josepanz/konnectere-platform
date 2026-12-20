import { createApp } from './app.js';
import { loadConfig } from './config.js';

async function bootstrap(): Promise<void> {
  const app = await createApp();
  await app.listen(loadConfig().port);
}

bootstrap().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
