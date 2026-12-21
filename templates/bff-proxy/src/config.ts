export interface AppConfig {
  port: number;
  trustProxy: boolean;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port <= 0) throw new Error(`PORT inválido: ${env.PORT}`);
  return { port, trustProxy: env.TRUST_PROXY === 'true' };
}
