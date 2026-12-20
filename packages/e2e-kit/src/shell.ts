import { expect, type Locator, type Page } from '@playwright/test';
import { LABELS, userMenuLabel, type ThemeMode } from './labels.js';
import { expectLoggedIn, type ExpectLoggedInOptions } from './session.js';

/** Page object del shell (layout de `@konnectere/ui`): navegación entre MFEs, menú de usuario, idioma, tema, paleta. */
export class ShellPage {
  constructor(
    readonly page: Page,
    private readonly labels: { navigation?: string | RegExp } = {},
  ) {}

  /** Navegación principal (sidebar). */
  nav(): Locator {
    return this.page.getByRole('navigation', { name: this.labels.navigation ?? LABELS.navigation });
  }

  async goto(path: string): Promise<void> {
    await this.page.goto(path);
  }

  async expectLoggedIn(options: ExpectLoggedInOptions = {}): Promise<void> {
    await expectLoggedIn(this.page, {
      ...(this.labels.navigation ? { navigation: this.labels.navigation } : {}),
      ...options,
    });
  }

  /**
   * Muestra un ítem de la sidebar SIN navegar: si está dentro de un grupo plegado (un MFE con submenú) despliega el grupo y
   * espera a que el ítem sea visible. Devuelve el locator del ítem (para verificar su texto, estado activo, etc.).
   */
  async revealNavItem(item: string | RegExp, group?: string | RegExp): Promise<Locator> {
    const nav = this.nav();
    const target = nav.getByText(item, { exact: typeof item === 'string' }).first();
    if (group !== undefined && !(await target.isVisible()))
      await nav.getByRole('button', { name: group, exact: typeof group === 'string' }).click();
    await target.waitFor({ state: 'visible' });
    return target;
  }

  /**
   * Navega con un ítem de la sidebar: lo muestra (`revealNavItem`, despliega el grupo si hace falta) y le hace click.
   * Devuelve el ítem ya clickeado. Para solo desplegar sin navegar, `revealNavItem`.
   */
  async openNavItem(item: string | RegExp, group?: string | RegExp): Promise<Locator> {
    const target = await this.revealNavItem(item, group);
    await target.click();
    return target;
  }

  /** Navega a un MFE por la sidebar y espera la URL de destino. */
  async gotoModule(
    item: string | RegExp,
    url: string | RegExp,
    group?: string | RegExp,
  ): Promise<void> {
    await this.openNavItem(item, group);
    await expect(this.page).toHaveURL(url);
  }

  /** Abre el menú de usuario (por nombre visible o el primero que coincida). */
  async openUserMenu(displayName?: string): Promise<void> {
    await this.page
      .getByRole('button', { name: displayName ? userMenuLabel(displayName) : LABELS.userMenu })
      .first()
      .click();
  }

  /** Cierra sesión desde el menú de usuario y espera la pantalla de salida o el login. */
  async logout(displayName?: string): Promise<void> {
    await this.openUserMenu(displayName);
    await this.page.getByRole('menuitem', { name: LABELS.logout }).click();
    await expect(this.page).toHaveURL(/\/auth\/(?:logged-out|login)/);
  }

  /** Cambia el idioma con el selector del topbar (`option` por nombre visible, p. ej. `English`). */
  async setLanguage(option: string | RegExp): Promise<void> {
    await this.page.getByRole('combobox', { name: LABELS.language }).click();
    await this.page.getByRole('option', { name: option }).click();
  }

  /** Cambia el tema (claro/oscuro/sistema) con el menú del topbar. */
  async setTheme(mode: ThemeMode): Promise<void> {
    await this.page.getByRole('button', { name: LABELS.theme }).click();
    await this.page.getByRole('menuitemradio', { name: LABELS.themes[mode] }).click();
  }

  /** Abre la paleta de comandos (Ctrl/Cmd+K) y elige una entrada por texto. */
  async runCommand(text: string | RegExp): Promise<void> {
    await this.page.keyboard.press('ControlOrMeta+k');
    await this.page.getByRole('dialog').getByText(text).first().click();
  }

  /** Botón de la campana de notificaciones (content-web). */
  notifications(): Locator {
    return this.page.getByRole('button', { name: LABELS.notifications });
  }
}
