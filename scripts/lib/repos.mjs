// Repos del ecosistema Konnectere (owner por defecto y lista para --all).
export const DEFAULT_OWNER = 'josepanz';
export const ECOSYSTEM_REPOS = [
  'konnectere-platform',
  'konnectere-ui',
  'konnectere-shell',
  'konnectere-auth-web',
  'konnectere-auth-bff',
  'konnectere-admin-web',
  'konnectere-admin-bff',
  'konnectere-crm-web',
  'konnectere-crm-bff',
  'konnectere-content',
  'konnectere-content-web',
];

/** `repo` -> `josepanz/repo`; `owner/repo` se respeta. */
export function qualify(repo, owner = DEFAULT_OWNER) {
  return repo.includes('/') ? repo : `${owner}/${repo}`;
}

/**
 * Argumentos comunes de apply-rulesets / enable-security-features: `<repo...|--all> [--dry-run]`.
 * Lanza ante flags desconocidos (un typo en `--dry-run` ejecutaría la acción real).
 */
export function parseRepoArgs(argv) {
  const known = new Set(['--all', '--dry-run']);
  const unknown = argv.filter((a) => a.startsWith('-') && !known.has(a));
  if (unknown.length > 0) throw new Error(`Flag(s) desconocido(s): ${unknown.join(', ')}`);
  return {
    dryRun: argv.includes('--dry-run'),
    all: argv.includes('--all'),
    positional: argv.filter((a) => !a.startsWith('-')),
  };
}

/** Resuelve la lista de repos de los argumentos (`--all` = todo el ecosistema). */
export function resolveRepos(positional, all) {
  const list = all ? ECOSYSTEM_REPOS : positional;
  return list.map((r) => qualify(r));
}

/** CLI: devuelve `{ dryRun, repos }` o termina con código 2 (flag desconocido o sin repos). */
export function readRepoArgs(argv, usage) {
  let args;
  try {
    args = parseRepoArgs(argv);
  } catch (error) {
    console.error(`${error.message}\n${usage}`);
    process.exit(2);
  }
  const repos = resolveRepos(args.positional, args.all);
  if (repos.length === 0) {
    console.error(usage);
    process.exit(2);
  }
  return { dryRun: args.dryRun, repos };
}
