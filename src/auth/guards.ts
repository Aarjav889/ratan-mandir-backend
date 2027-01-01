import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import type { Request } from "express";
import {
  ADMIN_COOKIE,
  CUSTOMER_COOKIE,
  AdminSessionPayload,
  CustomerSessionPayload,
  SessionService,
} from "./session.service";
import { unauthorized } from "../common/zod";

export type AuthedRequest = Request & { admin?: AdminSessionPayload; customer?: CustomerSessionPayload };

@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly sessions: SessionService) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const token = req.cookies?.[ADMIN_COOKIE];
    const session = token ? await this.sessions.verify(token) : null;
    if (!session || session.role !== "admin") throw unauthorized();
    req.admin = session;
    return true;
  }
}

/** Attaches the customer session when there is one; never rejects (guest checkout). */
@Injectable()
export class OptionalCustomerGuard implements CanActivate {
  constructor(private readonly sessions: SessionService) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const token = req.cookies?.[CUSTOMER_COOKIE];
    const session = token ? await this.sessions.verify(token) : null;
    if (session?.role === "customer") req.customer = session;
    return true;
  }
}

@Injectable()
export class CustomerGuard implements CanActivate {
  constructor(private readonly sessions: SessionService) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const token = req.cookies?.[CUSTOMER_COOKIE];
    const session = token ? await this.sessions.verify(token) : null;
    if (!session || session.role !== "customer") throw unauthorized();
    req.customer = session;
    return true;
  }
}
