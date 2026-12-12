import { base } from './base.js';

/** Preset NestJS: base sin `consistent-type-imports` (la DI necesita imports de valor por metadata). */
export const nest = [
  ...base,
  {
    rules: {
      '@typescript-eslint/consistent-type-imports': 'off',
      '@typescript-eslint/no-extraneous-class': 'off',
    },
  },
];
