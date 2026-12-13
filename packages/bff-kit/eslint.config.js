import { nest } from '@josepanz/konnectere-eslint-config';

export default [
  ...nest,
  { ignores: ['dist', 'coverage'] },
  {
    // Utilidades de tests de integración (no son tests en sí mismas): el guard de CI define un test
    // que falla a propósito y un describe.skip cuando falta la base.
    files: ['**/*.testing.ts'],
    rules: {
      'sonarjs/assertions-in-tests': 'off',
      'sonarjs/no-skipped-tests': 'off',
      'sonarjs/sql-queries': 'off',
    },
  },
];
