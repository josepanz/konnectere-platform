import { nest } from '@konnectere/eslint-config';

export default [...nest, { ignores: ['dist', 'coverage', 'scripts'] }];
