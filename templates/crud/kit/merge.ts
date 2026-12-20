type Catalog = Record<string, Record<string, string>>;

/** Une el catálogo generado con los textos de los overrides (los overrides ganan). */
export function mergeMessages(
  base: Catalog,
  extra: readonly (Readonly<Record<string, Readonly<Record<string, string>>>> | undefined)[],
): Catalog {
  const out: Catalog = {};
  for (const [locale, messages] of Object.entries(base)) out[locale] = { ...messages };
  for (const catalog of extra) {
    for (const [locale, messages] of Object.entries(catalog ?? {})) {
      out[locale] = { ...(out[locale] ?? {}), ...messages };
    }
  }
  return out;
}
