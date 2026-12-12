import { z } from 'zod';

/** Entrada del registro de remotes del modo Module Federation (runtime). */
export const remoteEntrySchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]*$/),
  /** URL del remoteEntry del MFE. */
  url: z.url(),
  enabled: z.boolean(),
});

export const remoteRegistrySchema = z.array(remoteEntrySchema).superRefine((entries, ctx) => {
  const seen = new Set<string>();
  entries.forEach((entry, index) => {
    if (seen.has(entry.id)) {
      ctx.addIssue({ code: 'custom', message: `id duplicado: ${entry.id}`, path: [index, 'id'] });
    }
    seen.add(entry.id);
  });
});

export type RemoteEntry = z.infer<typeof remoteEntrySchema>;
export type RemoteRegistry = z.infer<typeof remoteRegistrySchema>;

/** Parsea y valida el JSON del registro; lanza si es inválido. */
export function parseRemoteRegistry(input: unknown): RemoteRegistry {
  return remoteRegistrySchema.parse(input);
}
