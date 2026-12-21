import { base } from '@josepanz/konnectere-eslint-config';

export default [
  ...base,
  { ignores: ['dist', 'coverage', 'playwright-report', 'test-results', 'templates'] },
];
