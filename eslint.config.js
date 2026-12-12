import { base } from '@josepanz/konnectere-eslint-config/base';

// Lint de los scripts de la raíz (scripts/**); los paquetes llevan su propio eslint.config.js.
export default [
  ...base,
  { ignores: ['packages/**', 'templates/**', 'node_modules/**'] },
  // Son CLIs: imprimir en stdout es su salida, no logging.
  { rules: { 'no-console': 'off' } },
  {
    // Misma raz�n que los *.test.ts del preset: un describe() agrupa decenas de casos.
    files: ['**/*.test.mjs'],
    rules: {
      'max-lines-per-function': 'off',
      'max-lines': 'off',
      'sonarjs/no-duplicate-string': 'off',
    },
  },
];
