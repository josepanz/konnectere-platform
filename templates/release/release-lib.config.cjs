// Plantilla Konnectere (librerías): semantic-release. master = estable (latest), qa = next, develop = beta.
// La publicación va por scripts/publish-with-retry.mjs (reintento ante el 409 de GitHub Packages en el
// primer release de un paquete nuevo). Requiere el devDependency @semantic-release/exec.
module.exports = {
  branches: [
    'master',
    { name: 'qa', prerelease: 'next', channel: 'next' },
    { name: 'develop', prerelease: 'beta', channel: 'beta' },
  ],
  plugins: [
    ['@semantic-release/commit-analyzer', { preset: 'conventionalcommits' }],
    ['@semantic-release/release-notes-generator', { preset: 'conventionalcommits' }],
    ['@semantic-release/changelog', { changelogFile: 'CHANGELOG.md' }],
    ['@semantic-release/npm', { npmPublish: false }],
    [
      '@semantic-release/exec',
      { publishCmd: 'node scripts/publish-with-retry.mjs ${nextRelease.channel || "latest"}' },
    ],
    [
      '@semantic-release/git',
      {
        assets: ['CHANGELOG.md', 'package.json'],
        message: 'chore(release): ${nextRelease.version} [skip ci]',
      },
    ],
    '@semantic-release/github',
  ],
};
