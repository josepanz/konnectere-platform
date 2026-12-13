import { SetMetadata, UseGuards, applyDecorators } from '@nestjs/common';
import { ServiceAuthGuard } from './service-auth.guard.js';

export const SERVICE_TO_SERVICE_KEY = 'knx:service-to-service';

/**
 * Marca una ruta (o controlador) como llamada M2M con `X-Api-Key`: aplica `ServiceAuthGuard` y le
 * indica a `CsrfGuard` (global) que no exija token CSRF cuando la request trae `X-Api-Key` y no trae
 * cookie de sesión. No es `@Public()`: no desactiva CSRF para nadie que tenga cookie de sesión.
 * Combinalo con `@Public()` si la ruta tampoco usa sesión de usuario (típico de `/internal/*`).
 */
export function ServiceToService(): ClassDecorator & MethodDecorator {
  return applyDecorators(SetMetadata(SERVICE_TO_SERVICE_KEY, true), UseGuards(ServiceAuthGuard));
}
