import { base } from './base.js';

const MAX_PARAMS = 4;
const tooMany = `[params.length>${MAX_PARAMS}]`;

/**
 * Preset NestJS: base sin `consistent-type-imports` (la DI necesita imports de valor por metadata) y con `max-params`
 * que exceptúa a los constructores (la inyección de dependencias los hace crecer sin que haya un problema de diseño
 * en la firma; si pasan de ~6 conviene dividir el provider).
 */
export const nest = [
  ...base,
  {
    rules: {
      '@typescript-eslint/consistent-type-imports': 'off',
      '@typescript-eslint/no-extraneous-class': 'off',
      'max-params': 'off',
      'no-restricted-syntax': [
        'error',
        ...[
          `FunctionDeclaration${tooMany}`,
          `ArrowFunctionExpression${tooMany}`,
          `FunctionExpression${tooMany}`,
        ].map((selector) => ({
          selector: selector.startsWith('FunctionExpression')
            ? `:not(MethodDefinition[kind='constructor']) > ${selector}`
            : selector,
          message: `Más de ${MAX_PARAMS} parámetros: agrupar en un objeto (los constructores de Nest están exceptuados).`,
        })),
      ],
    },
  },
];
