import { Body, Controller, Get, HttpCode, Post, Req, Res, UseGuards, HttpException } from "@nestjs/common";
import type { Response } from "express";
import { OtpChannel } from "@prisma/client";
import { z } from "zod";
import { PrismaService } from "../prisma/prisma.service";
import { CUSTOMER_COOKIE, CUSTOMER_MAX_AGE, SessionService } from "../auth/session.service";
import { AuthedRequest, CustomerGuard } from "../auth/guards";
import { clearSessionCookie, setSessionCookie } from "../common/cookies";
import { parseOrThrow } from "../common/zod";
import { clientIp } from "../common/client-ip";
import { OrdersService } from "../orders/orders.service";
import { OtpService, normalizeIdentifier } from "../otp/otp.service";

const channelSchema = z.enum(["whatsapp", "email"]).transform((c) => (c === "whatsapp" ? OtpChannel.WHATSAPP : OtpChannel.EMAIL));

const sendSchema = z.object({ channel: channelSchema, identifier: z.string().min(1) });
const verifySchema = sendSchema.extend({
  code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code"),
  name: z.string().trim().max(100).optional(),
});

type SessionCustomer = { id: string; name: string; email: string | null; loginPhone: string | null };

const BAD_IDENTIFIER = (channel: OtpChannel) =>
  new HttpException(
    { error: channel === "WHATSAPP" ? "Enter a valid 10-digit Indian mobile number" : "Enter a valid email address" },
    400
  );

@Controller("account")
export class AccountController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly otp: OtpService,
    private readonly ordersService: OrdersService
  ) {}

  private async startSession(res: Response, customer: SessionCustomer) {
    const token = await this.sessions.signCustomer({ customerId: customer.id });
    setSessionCookie(res, CUSTOMER_COOKIE, token, CUSTOMER_MAX_AGE);
    return {
      customer: { id: customer.id, name: customer.name, email: customer.email, loginPhone: customer.loginPhone },
    };
  }

  /** Picks up orders placed as a guest. A failure here must not block the login. */
  private async claimGuestOrders(customerId: string, channel: OtpChannel, identifier: string) {
    try {
      await this.ordersService.claimGuestOrders(
        customerId,
        channel === "WHATSAPP" ? { paymentPhone: identifier } : { paymentEmail: identifier }
      );
    } catch (error) {
      console.error(`Could not claim guest orders for customer ${customerId}`, error);
    }
  }

  private parse<S extends z.ZodTypeAny>(schema: S, body: unknown): z.infer<S> {
    return parseOrThrow(schema, body, (e) => ({
      status: 400,
      body: { error: e.issues[0]?.message ?? "Invalid request" },
    }));
  }

  private customerBy(channel: OtpChannel, identifier: string) {
    return channel === "WHATSAPP"
      ? this.prisma.customer.findUnique({ where: { loginPhone: identifier } })
      : this.prisma.customer.findUnique({ where: { email: identifier } });
  }

  /** Log in or sign up: sends a code to a WhatsApp number or an email address. */
  @Post("send-otp")
  @HttpCode(200)
  async sendOtp(@Body() body: unknown, @Req() req: AuthedRequest) {
    const { channel, identifier: raw } = this.parse(sendSchema, body);
    const identifier = normalizeIdentifier(channel, raw);
    if (!identifier) throw BAD_IDENTIFIER(channel);
    // Same response whether or not an account exists.
    return this.otp.send(channel, identifier, clientIp(req));
  }

  @Post("verify-otp")
  @HttpCode(200)
  async verifyOtp(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const { channel, identifier: raw, code, name } = this.parse(verifySchema, body);
    const identifier = normalizeIdentifier(channel, raw);
    if (!identifier) throw BAD_IDENTIFIER(channel);

    await this.otp.verify(channel, identifier, code);

    const now = new Date();
    const verified = channel === "WHATSAPP" ? { phoneVerifiedAt: now } : { emailVerifiedAt: now };
    let customer = await this.customerBy(channel, identifier);
    if (customer) {
      customer = await this.prisma.customer.update({ where: { id: customer.id }, data: verified });
    } else {
      try {
        customer = await this.prisma.customer.create({
          data:
            channel === "WHATSAPP"
              ? { name: name || "Customer", phone: identifier, loginPhone: identifier, ...verified }
              : { name: name || "Customer", email: identifier, ...verified },
        });
      } catch (error) {
        if ((error as { code?: string })?.code !== "P2002") throw error;
        customer = await this.customerBy(channel, identifier); // lost a race with another verify
        if (!customer) throw error;
      }
    }
    await this.claimGuestOrders(customer.id, channel, identifier);
    return this.startSession(res, customer);
  }

  /** Logged in: add the other login method (or change it) after proving ownership. */
  @Post("link/send-otp")
  @HttpCode(200)
  @UseGuards(CustomerGuard)
  async linkSend(@Body() body: unknown, @Req() req: AuthedRequest) {
    const { channel, identifier: raw } = this.parse(sendSchema, body);
    const identifier = normalizeIdentifier(channel, raw);
    if (!identifier) throw BAD_IDENTIFIER(channel);
    const owner = await this.customerBy(channel, identifier);
    if (owner && owner.id !== req.customer!.customerId) {
      throw new HttpException({ error: "This number or email is already used by another account." }, 409);
    }
    return this.otp.send(channel, identifier, clientIp(req));
  }

  @Post("link/verify-otp")
  @HttpCode(200)
  @UseGuards(CustomerGuard)
  async linkVerify(@Body() body: unknown, @Req() req: AuthedRequest) {
    const { channel, identifier: raw, code } = this.parse(verifySchema, body);
    const identifier = normalizeIdentifier(channel, raw);
    if (!identifier) throw BAD_IDENTIFIER(channel);
    await this.otp.verify(channel, identifier, code);

    const now = new Date();
    try {
      const customer = await this.prisma.customer.update({
        where: { id: req.customer!.customerId },
        data:
          channel === "WHATSAPP"
            ? { loginPhone: identifier, phoneVerifiedAt: now }
            : { email: identifier, emailVerifiedAt: now },
        select: { id: true, name: true, email: true, loginPhone: true },
      });
      await this.claimGuestOrders(customer.id, channel, identifier);
      return { customer };
    } catch (error) {
      if ((error as { code?: string })?.code === "P2002") {
        throw new HttpException({ error: "This number or email is already used by another account." }, 409);
      }
      throw error;
    }
  }

  @Post("logout")
  @HttpCode(200)
  logout(@Res({ passthrough: true }) res: Response) {
    clearSessionCookie(res, CUSTOMER_COOKIE);
    return { ok: true };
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
        select: { id: true, name: true, email: true, loginPhone: true },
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
