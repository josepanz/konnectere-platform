import {
  expect,
  expectA11y,
  loginViaApi,
  mockSession,
  scanBasicA11y,
  sessionFixture,
  test,
} from '../src/index.js';

test.describe('e2e-kit contra la app de prueba', () => {
  test('login por formulario, navegación entre módulos, idioma, tema, paleta y logout', async ({
    page,
    shell,
    login,
  }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/auth\/login/);
    await login();
    await expect(page.getByRole('heading', { name: 'Hola, Usuario Demo' })).toBeVisible();
    // revealNavItem despliega el grupo sin navegar; gotoModule después hace el click.
    await expect(await shell.revealNavItem('Contactos', 'CRM')).toBeVisible();
    await expect(page).toHaveURL(/\/$/);
    await shell.gotoModule('Contactos', /\/crm\/contacts$/, 'CRM');
    await expect(page.getByRole('heading', { name: 'Contactos' })).toBeVisible();
    await shell.runCommand('Inicio');
    await expect(page).toHaveURL(/\/$/);
    await shell.setTheme('dark');
    await expect(page.locator('html')).toHaveClass(/dark/);
    await shell.setLanguage('English');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
    await shell.logout('Usuario Demo');
  });

  test.describe('login por API', () => {
    test.use({ loginMode: 'api' });
    test('crea la sesión con el doble envío CSRF y entra directo', async ({ page, login }) => {
      await login();
      await expect(page.getByRole('heading', { name: 'Hola, Usuario Demo' })).toBeVisible();
    });
    test('credenciales inválidas fallan con el status', async ({ page, baseURL }) => {
      await expect(loginViaApi(page, { baseURL, user: 'demo', password: 'mal' })).rejects.toThrow(
        /HTTP 401/,
      );
    });
  });

  test.describe('sesión simulada (msw) con permisos por test', () => {
    test.use({ sessionMock: 'msw', sessionPermissions: ['crm:contacts.read'] });
    test('entra sin login y la sesión tiene los permisos', async ({ page, shell, session }) => {
      await page.goto('/');
      await shell.expectLoggedIn();
      expect(session?.permissions).toEqual(['crm:contacts.read']);
      await expect(page.getByRole('heading', { name: /Hola, Usuario E2E/ })).toBeVisible();
    });
  });

  test('sesión simulada por route mock', async ({ page, shell }) => {
    await mockSession(page, sessionFixture({ displayName: 'Ruta Mock' }));
    await page.goto('/');
    await shell.expectLoggedIn();
    await expect(page.getByRole('heading', { name: 'Hola, Ruta Mock' })).toBeVisible();
  });

  test('problems junta errores de consola y 5xx', async ({ page, problems }) => {
    await mockSession(page, sessionFixture());
    await page.goto('/boom');
    await expect.poll(() => problems.length).toBeGreaterThanOrEqual(2);
    expect(problems.some((p) => p.startsWith('http 500'))).toBe(true);
    expect(problems.some((p) => p.includes('algo falló'))).toBe(true);
  });

  test('accesibilidad básica', async ({ page, login }) => {
    await login();
    await expectA11y(page);
    await page.evaluate(() => {
      document.documentElement.removeAttribute('lang');
      document
        .querySelector('main')
        ?.insertAdjacentHTML('beforeend', '<button></button><input id="x" />');
    });
    const rules = (await scanBasicA11y(page)).map((i) => i.rule).sort();
    expect(rules).toEqual(['control-name', 'form-label', 'html-lang']);
  });
});
