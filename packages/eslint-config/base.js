import js from '@eslint/js';
import globals from 'globals';
import sonarjs from 'eslint-plugin-sonarjs';
import tseslint from 'typescript-eslint';

/** Preset base: TS strict, sin `any`, imports de tipos explícitos. */
export const base = tseslint.config(
  { ignores: ['dist/**', 'coverage/**', 'node_modules/**'] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      eqeqeq: ['error', 'always'],
      'no-console': ['warn', { allow: ['warn', 'error'] }],
    },
  },
  sonarjs.configs.recommended,
  {
    // Calidad (KISS/SOLID/DRY): límites de tamaño y complejidad. sonarjs/cognitive-complexity (15) ya viene en recommended.
    rules: {
      complexity: ['error', 15],
      'max-depth': ['error', 4],
      'max-params': ['error', 4],
      'max-lines-per-function': ['error', { max: 80, skipBlankLines: true, skipComments: true }],
      'max-lines': ['error', { max: 400, skipBlankLines: true, skipComments: true }],
      // Ruido frente al estilo del repo (ver README del paquete): se reportan pero no rompen el CI.
      'sonarjs/todo-tag': 'warn',
      'sonarjs/no-commented-code': 'warn',
      'sonarjs/no-duplicate-string': 'warn',
      'sonarjs/pseudo-random': 'warn',
      'sonarjs/no-clear-text-protocols': 'warn',
      'sonarjs/no-hardcoded-ip': 'warn',
      'sonarjs/no-os-command-from-path': 'warn',
      'sonarjs/no-nested-conditional': 'warn',
      'sonarjs/no-nested-template-literals': 'warn',
      'sonarjs/no-nested-assignment': 'warn',
      'sonarjs/void-use': 'warn',
      'sonarjs/public-static-readonly': 'warn',
      'sonarjs/use-type-alias': 'warn',
      'sonarjs/concise-regex': 'warn',
      'sonarjs/regex-complexity': 'warn',
      'sonarjs/sql-queries': 'warn',
      'sonarjs/no-globals-shadowing': 'warn',
      // Duplica a @typescript-eslint/no-unused-vars (que respeta el prefijo `_`).
      'sonarjs/no-unused-vars': 'off',
    },
  },
  {
    files: ['**/*.test.ts', '**/*.test.tsx', '**/*.spec.ts', '**/*.spec.tsx', '**/test/**'],
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off',
      // Un describe() agrupa decenas de casos: el largo de la suite no es complejidad de producción.
      'max-lines-per-function': 'off',
      'max-lines': 'off',
      'sonarjs/no-duplicate-string': 'off',
      'sonarjs/no-hardcoded-passwords': 'off',
      'sonarjs/no-hardcoded-secrets': 'off',
      // Los helpers de supertest/page objects hacen la aserción fuera del `it`.
      'sonarjs/assertions-in-tests': 'off',
      'sonarjs/prefer-specific-assertions': 'warn',
      'sonarjs/no-clear-text-protocols': 'off',
      'sonarjs/no-hardcoded-ip': 'off',
    },
  },
);
