import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  Optional,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  hasPermission,
  type Permission,
  type PermissionMode,
} from '@josepanz/konnectere-contracts';
import { type AuditEventSink } from './audit/audit-events.js';
import { actorOf, type AuditRequest } from './audit/data-audit.interceptor.js';
import { maskIp, summarizeUserAgent } from './audit/sanitize.js';
import { AUDIT_EVENT_SINK } from './audit/types.js';
import { headerValue } from './cookies.js';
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
  constructor(
    private readonly reflector: Reflector,
    @Optional() @Inject(AUDIT_EVENT_SINK) private readonly auditSink?: AuditEventSink,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const requirement = this.reflector.getAllAndOverride<PermissionsRequirement | undefined>(
      PERMISSIONS_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!requirement) return true;
    const request = context.switchToHttp().getRequest<RequestLike>();
    const session = request.session;
    if (!session) throw new UnauthorizedException('Sesión requerida');
    if (!hasPermission(session.permissions, requirement.permissions, requirement.mode)) {
      this.emitDenied(request, requirement);
      throw new ForbiddenException('Permisos insuficientes');
    }
    return true;
  }

  /** Evento `PERMISSION_DENIED` (best-effort: un fallo del sink nunca cambia la respuesta 403). */
  private emitDenied(request: RequestLike, requirement: PermissionsRequirement): void {
    const sink = this.auditSink;
    if (!sink) return;
    try {
      const path = (request.url ?? '').split('?')[0] ?? '';
      const pending = sink.emit({
        code: 'PERMISSION_DENIED',
        outcome: 'denied',
        actor: actorOf(request as AuditRequest) || 'anonymous',
        resource: `${request.method} ${path}`.slice(0, 200),
        module: requirement.permissions[0]?.split(':')[0],
        traceId: request.traceId ?? request.requestId,
        ip: maskIp((request as AuditRequest).ip),
        userAgent: summarizeUserAgent(headerValue(request.headers['user-agent'])),
        detail: {
          resource: `${request.method} ${path}`.slice(0, 200),
          required: requirement.permissions.join(','),
          mode: requirement.mode,
        },
      });
      // El outbox inserta en la base: sin transacción propia, un fallo no debe llegar al llamador.
      void Promise.resolve(pending).catch(() => undefined);
    } catch {
      // La auditoría no puede romper el control de acceso.
    }
  }
}
