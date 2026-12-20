# @konnectere/e2e-kit

Fixtures y helpers de Playwright para el ecosistema: `konnectereConfig`, `test` con `shell`/`login`/`problems`/sesión simulada
con permisos por test, `ShellPage`, mocks de API, `collectProblems` y `expectA11y` (axe opcional).

```ts
import { test, expect } from '@konnectere/e2e-kit';

test('navega al CRM', async ({ page, shell, login }) => {
  await page.goto('/');
  await login();
  await shell.gotoModule('Contactos', /\/crm\/contacts$/, 'CRM');
});
```

Guía completa y cómo adoptarlo: `docs/guide/e2e-kit.md` de konnectere-platform. Plantillas: `templates/`.
