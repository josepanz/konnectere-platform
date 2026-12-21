// Plantilla: e2e/example.spec.ts de un repo web.
import { expect, expectA11y, test } from '@konnectere/e2e-kit';

test('login, navegación y accesibilidad básica', async ({ page, shell, login }) => {
  await page.goto('/');
  await login(); // formulario de auth-web con E2E_USER/E2E_PASSWORD (demo/demo con MSW)
  await shell.gotoModule('Contactos', /\/crm\/contacts$/, 'CRM');
  await expect(page.getByRole('heading', { name: 'Contactos' })).toBeVisible();
  await expectA11y(page, { axe: true }); // axe requiere @axe-core/playwright instalado
});

test.describe('sin permiso de escritura', () => {
  // Sesión simulada sin IdP (mocks MSW del shell), con los permisos del test.
  test.use({ sessionMock: 'msw', sessionPermissions: ['crm:contacts.read'] });
  test('no muestra el botón de alta', async ({ page, shell }) => {
    await page.goto('/crm/contacts');
    await shell.expectLoggedIn();
    await expect(page.getByRole('button', { name: /Nuevo contacto/ })).toHaveCount(0);
  });
});

test('@real smoke contra el ecosistema (E2E_REAL=true)', async ({ page, login, problems }) => {
  await login({ user: process.env.E2E_LOCAL_USER, password: process.env.E2E_LOCAL_PASSWORD });
  await page.goto('/about');
  expect(problems).toEqual([]);
});
