import { Injectable } from "@nestjs/common";
import { OtpChannel } from "@prisma/client";
import { OtpDeliveryError, OtpSender, devLog } from "./otp-sender";

/**
 * Email via Sender (sender.net) transactional API.
 * Env: SENDER_API_KEY, EMAIL_FROM (a verified sender/domain in Sender), EMAIL_FROM_NAME.
 */
@Injectable()
export class SenderEmailSender implements OtpSender {
  readonly channel = OtpChannel.EMAIL;

  async send(to: string, code: string, ttlMinutes: number): Promise<void> {
    const key = process.env.SENDER_API_KEY;
    const from = process.env.EMAIL_FROM;
    if (!key || !from) {
      if (process.env.NODE_ENV === "production") throw new OtpDeliveryError("Email is not configured");
      return devLog("EMAIL", to, code);
    }
    const res = await fetch("https://api.sender.net/v2/message/send", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        from: { email: from, name: process.env.EMAIL_FROM_NAME ?? "Ratan Mandir" },
        to: { email: to },
        subject: `${code} is your Ratan Mandir login code`,
        html: `<p>Your Ratan Mandir login code is:</p><p style="font-size:26px;letter-spacing:4px"><b>${code}</b></p><p>It expires in ${ttlMinutes} minutes. If you did not ask for it, ignore this email.</p>`,
        text: `Your Ratan Mandir login code is ${code}. It expires in ${ttlMinutes} minutes. If you did not ask for it, ignore this email.`,
      }),
    }).catch(() => null);
    if (!res || !res.ok) {
      console.error("Sender OTP email failed", res?.status, res ? await res.text().catch(() => "") : "network");
      throw new OtpDeliveryError("Could not send email");
    }
  }
}
