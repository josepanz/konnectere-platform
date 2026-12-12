import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import { base } from './base.js';

/** Preset React (libs y apps Vite): base + reglas de hooks + globals de browser. */
export const react = [
  ...base,
  reactHooks.configs.flat.recommended,
  { languageOptions: { globals: { ...globals.browser } } },
];
