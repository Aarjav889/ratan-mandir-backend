import { Body, Controller, Get, HttpCode, Post, Req, Res, UseGuards, HttpException } from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import { PrismaService } from "../prisma/prisma.service";
import { PasswordService } from "../auth/password.service";
import { CUSTOMER_COOKIE, CUSTOMER_MAX_AGE, SessionService } from "../auth/session.service";
import { AuthedRequest, CustomerGuard } from "../auth/guards";
import { clearSessionCookie, setSessionCookie } from "../common/cookies";
import { parseOrThrow } from "../common/zod";

const loginSchema = z.object({ email: z.string().email(), password: z.string().min(1) });

const signupSchema = z.object({
  name: z.string().min(1),
  email: z.string().email(),
  phone: z.string().optional(),
  password: z.string().min(8, "Password must be at least 8 characters"),
});

const forgotSchema = z
  .object({
    email: z.string().email(),
    phone: z.string().min(6),
    newPassword: z.string().min(8, "Password must be at least 8 characters"),
    confirmPassword: z.string().min(1),
  })
  .refine((d) => d.newPassword === d.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

// No email provider is configured, so identity is verified with the email +
// phone number captured at checkout instead of an emailed reset link.
const normalizePhone = (phone: string) => phone.replace(/\D/g, "");

@Controller("account")
export class AccountController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService
  ) {}

  private async startSession(res: Response, customer: { id: string; name: string; email: string }) {
    const token = await this.sessions.signCustomer({ customerId: customer.id, email: customer.email });
    setSessionCookie(res, CUSTOMER_COOKIE, token, CUSTOMER_MAX_AGE);
    return { customer: { id: customer.id, name: customer.name, email: customer.email } };
  }

  @Post("login")
  @HttpCode(200)
  async login(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const INVALID = { error: "Invalid email or password" };
    const { email, password } = parseOrThrow(loginSchema, body, () => ({ status: 401, body: INVALID }));

    const customer = await this.prisma.customer.findUnique({ where: { email } });
    // Generic failure for unknown email, no password set yet, or wrong password.
    if (!customer?.passwordHash || !(await this.passwords.verify(password, customer.passwordHash))) {
      throw new HttpException(INVALID, 401);
    }
    return this.startSession(res, customer);
  }

  @Post("signup")
  async signup(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const { name, email, phone, password } = parseOrThrow(signupSchema, body, (e) => ({
      status: 400,
      body: { error: "Invalid signup details", details: e.flatten() },
    }));

    const existing = await this.prisma.customer.findUnique({ where: { email } });
    if (existing) {
      throw new HttpException(
        { error: "An account with this email already exists. Please log in instead." },
        409
      );
    }

    const passwordHash = await this.passwords.hash(password);
    const customer = await this.prisma.customer.create({ data: { name, email, phone, passwordHash } });
    return this.startSession(res, customer);
  }

  @Post("logout")
  @HttpCode(200)
  logout(@Res({ passthrough: true }) res: Response) {
    clearSessionCookie(res, CUSTOMER_COOKIE);
    return { ok: true };
  }

  @Post("forgot-password")
  @HttpCode(200)
  async forgotPassword(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const { email, phone, newPassword } = parseOrThrow(forgotSchema, body, (e) => ({
      status: 400,
      body: { error: e.issues[0]?.message ?? "Invalid request", details: e.flatten() },
    }));

    const customer = await this.prisma.customer.findUnique({ where: { email } });
    if (!customer?.phone || normalizePhone(customer.phone) !== normalizePhone(phone)) {
      throw new HttpException({ error: "No account found with that email and phone number." }, 401);
    }

    const passwordHash = await this.passwords.hash(newPassword);
    const updated = await this.prisma.customer.update({ where: { id: customer.id }, data: { passwordHash } });
    return this.startSession(res, updated);
  }

  // Not guarded: returns { customer: null } when logged out (AuthContext relies on that).
  @Get("me")
  async me(@Req() req: AuthedRequest) {
    try {
      const token = req.cookies?.[CUSTOMER_COOKIE];
      const session = token ? await this.sessions.verify(token) : null;
      if (!session || session.role !== "customer") return { customer: null };

      const customer = await this.prisma.customer.findUnique({
        where: { id: session.customerId },
        select: { id: true, name: true, email: true },
      });
      return { customer };
    } catch (error) {
      console.error("GET /api/account/me error", error);
      throw new HttpException({ error: "Could not load account." }, 500);
    }
  }

  @Get("orders")
  @UseGuards(CustomerGuard)
  async orders(@Req() req: AuthedRequest) {
    const orders = await this.prisma.order.findMany({
      where: { customerId: req.customer!.customerId },
      include: {
        items: { include: { product: true, variant: true } },
        shippingAddress: true,
        invoice: { select: { invoiceNumber: true } },
      },
      orderBy: { createdAt: "desc" },
    });
    return { orders };
  }
}
