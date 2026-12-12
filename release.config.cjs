// semantic-release de raíz con versionado en lockstep para los paquetes de packages/* (ver ADR 0007).
// master = estable (latest), qa = prerelease next, develop = prerelease beta.
const channelFor = '${nextRelease.channel || "latest"}';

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
    [
      '@semantic-release/exec',
      {
        prepareCmd: 'node scripts/set-version.mjs ${nextRelease.version}',
        publishCmd: `node scripts/publish-with-retry.mjs ${channelFor} --recursive`,
      },
    ],
    [
      '@semantic-release/git',
      {
        assets: ['CHANGELOG.md', 'package.json', 'packages/*/package.json', 'pnpm-lock.yaml'],
        message: 'chore(release): ${nextRelease.version} [skip ci]',
      },
    ],
    '@semantic-release/github',
  ],
};
