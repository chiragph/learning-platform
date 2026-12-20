import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type { Request } from 'express';
import { AuthService } from '../auth/auth.service.js';
import { frontendOriginAllowed } from '../auth/frontend-origins.js';
import { readSessionToken } from '../auth/session-cookies.js';

export type Verified = Request & {
  account: Awaited<ReturnType<AuthService['session']>>;
};

function forRole(scope: 'admin' | 'student') {
  @Injectable()
  class RoleGuard implements CanActivate {
    constructor(@Inject(AuthService) readonly auth: AuthService) {}
    async canActivate(context: ExecutionContext) {
      const http = context.switchToHttp();
      http.getResponse().setHeader('Cache-Control', 'private, no-store');
      const request = http.getRequest<Verified>();
      if (!['GET', 'HEAD'].includes(request.method)) {
        if (!request.is('application/json'))
          throw new UnsupportedMediaTypeException();
        const { origin } = request.headers;
        if (
          request.headers['sec-fetch-site'] === 'cross-site' ||
          (origin && !frontendOriginAllowed(origin))
        )
          throw new ForbiddenException();
      }
      const account = await this.auth.session(readSessionToken(request, scope));
      if (account.user.role !== scope.toUpperCase())
        throw new ForbiddenException();
      request.account = account;
      return true;
    }
  }
  return RoleGuard;
}
export const AdminGuard = forRole('admin');
export const StudentGuard = forRole('student');
