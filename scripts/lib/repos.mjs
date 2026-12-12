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

/** Resuelve la lista de repos de los argumentos (`--all` = todo el ecosistema). */
export function resolveRepos(positional, all) {
  const list = all ? ECOSYSTEM_REPOS : positional;
  return list.map((r) => qualify(r));
}
