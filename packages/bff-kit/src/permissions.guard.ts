import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  hasPermission,
  type Permission,
  type PermissionMode,
} from '@josepanz/konnectere-contracts';
import type { RequestLike } from './types.js';

export const PERMISSIONS_KEY = 'konnectere:permissions';

export interface PermissionsRequirement {
  permissions: readonly Permission[];
  mode: PermissionMode;
}

export interface RequirePermissionsOptions {
  mode: PermissionMode;
}

function isOptions(
  value: Permission | RequirePermissionsOptions,
): value is RequirePermissionsOptions {
  return typeof value === 'object';
}

/**
 * `@RequirePermissions('crm:contacts.read')` o
 * `@RequirePermissions('crm:contacts.read', 'crm:contacts.write', { mode: 'all' })`.
 * Por defecto `any`. `platform:admin` siempre satisface.
 */
export function RequirePermissions(
  ...args: Array<Permission | RequirePermissionsOptions>
): MethodDecorator & ClassDecorator {
  const last = args[args.length - 1];
  const options = last !== undefined && isOptions(last) ? last : undefined;
  const permissions = args.filter((arg): arg is Permission => typeof arg === 'string');
  const requirement: PermissionsRequirement = { permissions, mode: options?.mode ?? 'any' };
  return SetMetadata(PERMISSIONS_KEY, requirement);
}

/** Debe ejecutarse después de `SessionGuard`. */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requirement = this.reflector.getAllAndOverride<PermissionsRequirement | undefined>(
      PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!requirement) return true;
    const session = context.switchToHttp().getRequest<RequestLike>().session;
    if (!session) throw new UnauthorizedException('Sesión requerida');
    if (!hasPermission(session.permissions, requirement.permissions, requirement.mode)) {
      throw new ForbiddenException('Permisos insuficientes');
    }
    return true;
  }
}
