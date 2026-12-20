import { useT, type TFunction } from '@konnectere/ui';
import { crudMessages, DEFAULT_LOCALE } from '../messages';

let currentLocale = DEFAULT_LOCALE;

/** Traductor del catálogo generado (referencia `crudMessages` para que el catálogo se registre siempre). */
export function useCrudT(): TFunction {
  return useT(crudMessages.ns);
}

/** Fija el idioma de `init(ctx)` (`ctx.i18n.locale`): lo usa la navegación, que se arma fuera de React. */
export function setCrudLocale(locale: string | undefined): void {
  currentLocale = locale ?? DEFAULT_LOCALE;
}

/** Texto del catálogo fuera de React (cae al idioma base y luego al default). */
export function crudText(key: string, locale: string = currentLocale): string {
  const base = locale.toLowerCase().split('-')[0] ?? DEFAULT_LOCALE;
  const { messages } = crudMessages;
  return messages[locale]?.[key] ?? messages[base]?.[key] ?? messages[DEFAULT_LOCALE]?.[key] ?? key;
}
