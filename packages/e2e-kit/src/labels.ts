/**
 * Nombres accesibles del shell y de `@konnectere/ui` en los idiomas base (es, en). Los helpers buscan por rol + nombre,
 * nunca por clases o test ids, así que sirven para cualquier instancia mientras no cambie el texto base (los overrides
 * del operador sí pueden cambiarlo: pasar el label propio en ese caso).
 */
export const LABELS = {
  /** `appShell.navigation` */
  navigation: /^(?:Navegación principal|Main navigation)$/,
  /** `topbar.userMenu` ("Menú de {name}" / "{name} menu") */
  userMenu: /^(?:Menú de .+|.+ menu)$/,
  /** `topbar.logout` */
  logout: /^(?:Cerrar sesión|Sign out)$/,
  /** `localeSwitcher.label` */
  language: /^(?:Idioma|Language)$/,
  /** `theme.change` */
  theme: /^(?:Cambiar tema|Change theme)$/,
  themes: {
    light: /^(?:Claro|Light)$/,
    dark: /^(?:Oscuro|Dark)$/,
    system: /^(?:Sistema|System)$/,
  },
  /** `topbar.notifications` (con o sin contador) */
  notifications: /^(?:Notificaciones|Notifications)/,
  /** Formulario de credenciales de auth-web. */
  login: {
    identifier: /usuario|correo|email|identificador|user(?:name)?|identifier/i,
    password: /contraseña|password/i,
    submit: /ingresar|iniciar sesión|entrar|sign in|log in/i,
  },
  /** Popup de anuncios al login (content-web). */
  announcementClose: /^(?:Cerrar|Siguiente|Close|Next)$/,
} as const;

export type ThemeMode = keyof typeof LABELS.themes;

/** Escapa un texto para usarlo literal dentro de un RegExp. */
export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Nombre del menú de usuario para un nombre visible concreto (es o en). */
export function userMenuLabel(displayName: string): RegExp {
  const name = escapeRegExp(displayName);
  return new RegExp(`^(?:Menú de ${name}|${name} menu)$`);
}
