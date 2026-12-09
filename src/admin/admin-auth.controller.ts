import { Body, Controller, Get, HttpCode, Post, Req, Res, UseGuards, HttpException } from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import { PrismaService } from "../prisma/prisma.service";
import { PasswordService } from "../auth/password.service";
import { ADMIN_COOKIE, ADMIN_MAX_AGE, SessionService } from "../auth/session.service";
import { AdminGuard, AuthedRequest } from "../auth/guards";
import { clearSessionCookie, setSessionCookie } from "../common/cookies";
import { parseOrThrow } from "../common/zod";

const schema = z.object({ email: z.string().email(), password: z.string().min(1) });

@Controller("admin")
export class AdminAuthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService
  ) {}

  @Post("login")
  @HttpCode(200)
  async login(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const data = parseOrThrow(schema, body, () => ({
      status: 400,
      body: { error: "A valid email and password are required" },
    }));

    const admin = await this.prisma.adminUser.findUnique({ where: { email: data.email.toLowerCase() } });
    // Same generic error whether the email doesn't exist or the password is wrong.
    if (!admin || !(await this.passwords.verify(data.password, admin.passwordHash))) {
      throw new HttpException({ error: "Invalid email or password" }, 401);
    }

    const token = await this.sessions.signAdmin({ adminId: admin.id, email: admin.email });
    setSessionCookie(res, ADMIN_COOKIE, token, ADMIN_MAX_AGE);
    return { ok: true };
  }

  @Post("logout")
  @HttpCode(200)
  @UseGuards(AdminGuard)
  logout(@Res({ passthrough: true }) res: Response) {
    clearSessionCookie(res, ADMIN_COOKIE);
    return { ok: true };
  }

  @Get("me")
  @UseGuards(AdminGuard)
  me(@Req() req: AuthedRequest) {
    return { email: req.admin!.email };
  }
}
