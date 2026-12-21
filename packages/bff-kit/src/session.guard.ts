import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SESSION_OPTIONS } from './constants.js';
import { cookieNames } from './cookie-config.js';
import { parseCookies } from './cookies.js';
import type { SessionModuleOptions } from './session.module.js';
import { SessionStore } from './session.store.js';
import type { RequestLike } from './types.js';

export const IS_PUBLIC = 'konnectere:public';
/** Marca un handler/controller como público (ej. `health`). */
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC, true);

/** Carga la sesión usando la cookie de sesión (`<prefix>_sid`, por defecto `knx_sid`) y la deja en `request.session`. */
@Injectable()
export class SessionGuard implements CanActivate {
  private readonly cookieName: string;
  private readonly slidingTouch: boolean;

  constructor(
    private readonly store: SessionStore,
    private readonly reflector: Reflector,
    @Inject(SESSION_OPTIONS) options: SessionModuleOptions,
  ) {
    this.cookieName = options.cookieName ?? cookieNames(options.cookies).session;
    this.slidingTouch = options.slidingTouch ?? false;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(IS_PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<RequestLike>();
    const sid = parseCookies(request.headers.cookie)[this.cookieName];
    if (!sid) throw new UnauthorizedException('Sesión requerida');
    const session = await this.store.get(sid);
    if (!session) throw new UnauthorizedException('Sesión inválida o expirada');
    request.session = session;
    if (this.slidingTouch) await this.store.touch(sid, session);
    return true;
  }
}
