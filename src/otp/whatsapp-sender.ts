import { Injectable } from "@nestjs/common";
import { OtpChannel } from "@prisma/client";
import { OtpDeliveryError, OtpSender, devLog } from "./otp-sender";

/**
 * WhatsApp Cloud API (Meta). Needs an approved AUTHENTICATION template with a
 * "copy code" button. Env: WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_ACCESS_TOKEN,
 * WHATSAPP_OTP_TEMPLATE, WHATSAPP_TEMPLATE_LANG (default en).
 */
@Injectable()
export class WhatsAppSender implements OtpSender {
  readonly channel = OtpChannel.WHATSAPP;

  async send(to: string, code: string): Promise<void> {
    const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
    const token = process.env.WHATSAPP_ACCESS_TOKEN;
    const template = process.env.WHATSAPP_OTP_TEMPLATE;
    if (!phoneId || !token || !template) {
      if (process.env.NODE_ENV === "production") throw new OtpDeliveryError("WhatsApp is not configured");
      return devLog("WHATSAPP", to, code);
    }
    const res = await fetch(`https://graph.facebook.com/v20.0/${phoneId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: to.replace(/^\+/, ""),
        type: "template",
        template: {
          name: template,
          language: { code: process.env.WHATSAPP_TEMPLATE_LANG ?? "en" },
          components: [
            { type: "body", parameters: [{ type: "text", text: code }] },
            { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: code }] },
          ],
        },
      }),
    }).catch(() => null);
    if (!res || !res.ok) {
      console.error("WhatsApp OTP send failed", res?.status, res ? await res.text().catch(() => "") : "network");
      throw new OtpDeliveryError("Could not send WhatsApp message");
    }
  }
}
