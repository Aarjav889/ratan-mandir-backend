import { HttpException, Inject, Injectable } from "@nestjs/common";
import { OtpChannel } from "@prisma/client";
import { createHmac, randomInt, timingSafeEqual } from "crypto";
import { PrismaService } from "../prisma/prisma.service";
import { OTP_SENDERS, OtpDeliveryError, OtpSender } from "./otp-sender";
import { normalizeMobile } from "../lib/mobile";

const TTL_MINUTES = 5;
const MAX_ATTEMPTS = 5;
const RESEND_SECONDS = 45;
const DAILY_PER_IDENTIFIER = 8;
const DAILY_PER_IP = 30;

export function normalizeEmail(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const v = input.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) && v.length <= 254 ? v : null;
}

/** Returns the canonical identifier for the channel, or null if invalid. */
export function normalizeIdentifier(channel: OtpChannel, raw: unknown): string | null {
  return channel === "WHATSAPP" ? normalizeMobile(raw) : normalizeEmail(raw);
}

@Injectable()
export class OtpService {
  private readonly senders: Map<OtpChannel, OtpSender>;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(OTP_SENDERS) senders: OtpSender[]
  ) {
    this.senders = new Map(senders.map((s) => [s.channel, s]));
  }

  private hash(identifier: string, code: string) {
    return createHmac("sha256", process.env.SESSION_SECRET!).update(`${identifier}:${code}`).digest("hex");
  }

  /** Creates and sends a code. Throws 429 on resend/daily limits, 502 if delivery fails. */
  async send(channel: OtpChannel, identifier: string, ip: string | null) {
    const now = new Date();
    const dayAgo = new Date(now.getTime() - 24 * 3600 * 1000);

    const last = await this.prisma.otpCode.findFirst({
      where: { channel, identifier },
      orderBy: { createdAt: "desc" },
    });
    if (last) {
      const wait = RESEND_SECONDS - Math.floor((now.getTime() - last.createdAt.getTime()) / 1000);
      if (wait > 0) {
        throw new HttpException({ error: `Please wait ${wait}s before asking for another code.`, retryAfter: wait }, 429);
      }
    }
    const [perId, perIp] = await Promise.all([
      this.prisma.otpCode.count({ where: { channel, identifier, createdAt: { gte: dayAgo } } }),
      ip ? this.prisma.otpCode.count({ where: { ip, createdAt: { gte: dayAgo } } }) : Promise.resolve(0),
    ]);
    if (perId >= DAILY_PER_IDENTIFIER || perIp >= DAILY_PER_IP) {
      throw new HttpException({ error: "Too many codes requested today. Please try again tomorrow." }, 429);
    }

    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    const row = await this.prisma.otpCode.create({
      data: {
        channel,
        identifier,
        codeHash: this.hash(identifier, code),
        expiresAt: new Date(now.getTime() + TTL_MINUTES * 60_000),
        ip,
      },
    });
    try {
      await this.senders.get(channel)!.send(identifier, code, TTL_MINUTES);
    } catch (e) {
      // Delivery failed: don't make the user wait out the resend timer.
      await this.prisma.otpCode.delete({ where: { id: row.id } }).catch(() => undefined);
      if (e instanceof OtpDeliveryError) {
        throw new HttpException({ error: "We could not send the code right now. Please try again shortly." }, 502);
      }
      throw e;
    }
    return { resendAfter: RESEND_SECONDS, expiresInMinutes: TTL_MINUTES };
  }

  /** Checks the latest live code. Throws 400 with one generic message on any failure. */
  async verify(channel: OtpChannel, identifier: string, code: string) {
    const BAD = new HttpException({ error: "Invalid or expired code" }, 400);
    const row = await this.prisma.otpCode.findFirst({
      where: { channel, identifier, consumedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
    });
    if (!row || row.attempts >= MAX_ATTEMPTS) throw BAD;

    // Count the attempt first so parallel guesses can't exceed the limit.
    const { count } = await this.prisma.otpCode.updateMany({
      where: { id: row.id, attempts: { lt: MAX_ATTEMPTS }, consumedAt: null },
      data: { attempts: { increment: 1 } },
    });
    if (count !== 1) throw BAD;

    const a = Buffer.from(this.hash(identifier, code));
    const b = Buffer.from(row.codeHash);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw BAD;

    const used = await this.prisma.otpCode.updateMany({
      where: { id: row.id, consumedAt: null },
      data: { consumedAt: new Date() },
    });
    if (used.count !== 1) throw BAD;
  }
}
