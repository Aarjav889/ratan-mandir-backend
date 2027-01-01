import { Injectable } from "@nestjs/common";
import Razorpay from "razorpay";
import crypto from "crypto";

/**
 * Razorpay integration helpers.
 *
 * Works in two modes:
 *  1. STUB MODE (default): when RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET are not
 *     set, a clearly-fake mock response is returned so the checkout flow can
 *     be built and demoed without a live Razorpay account.
 *  2. LIVE MODE: once real keys are set, the actual Razorpay SDK is used.
 *
 * Before going live, set LIVE keys in the deployment environment.
 */

export interface CreateRazorpayOrderInput {
  /** Amount in the smallest currency unit — paise for INR (e.g. ₹100 = 10000). */
  amountInPaise: number;
  receipt: string;
  notes?: Record<string, string>;
}

export interface CreateRazorpayOrderResult {
  id: string;
  amount: number;
  currency: string;
  status: string;
  isMock: boolean;
}

@Injectable()
export class RazorpayService {
  private getClient(): Razorpay | null {
    const keyId = process.env.RAZORPAY_KEY_ID;
    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    if (!keyId || !keySecret) return null;
    return new Razorpay({ key_id: keyId, key_secret: keySecret });
  }

  /** Creates a Razorpay order, or a mock order when no API keys are configured. */
  async createOrder(input: CreateRazorpayOrderInput): Promise<CreateRazorpayOrderResult> {
    const client = this.getClient();

    if (!client) {
      // Without keys nothing is really charged, so never accept orders like that in production.
      if (process.env.NODE_ENV === "production") throw new Error("Razorpay keys are not configured");
      // ---- STUB: no live Razorpay keys configured ----
      const mockId = `order_MOCK${Math.random().toString(36).slice(2, 12)}`;
      return { id: mockId, amount: input.amountInPaise, currency: "INR", status: "created", isMock: true };
    }

    const order = await client.orders.create({
      amount: input.amountInPaise,
      currency: "INR",
      receipt: input.receipt,
      notes: input.notes,
    });

    return {
      id: order.id,
      amount: Number(order.amount),
      currency: order.currency,
      status: order.status,
      isMock: false,
    };
  }

  /** Phone / email the payer gave Razorpay. Null in stub mode or if the lookup fails. */
  async fetchPayerContact(paymentId: string): Promise<{ contact?: unknown; email?: unknown } | null> {
    const client = this.getClient();
    if (!client) return null;
    try {
      const payment = await client.payments.fetch(paymentId);
      return { contact: payment.contact, email: payment.email };
    } catch (error) {
      console.error(`Could not read payment ${paymentId} from Razorpay`, error);
      return null;
    }
  }

  /**
   * Verifies the signature Razorpay sends after a successful checkout.
   * In stub mode (no key secret) this always returns true — DO NOT ship that
   * behaviour to production.
   */
  verifyPaymentSignature(params: { orderId: string; paymentId: string; signature: string }): boolean {
    const keySecret = process.env.RAZORPAY_KEY_SECRET;
    if (!keySecret) return process.env.NODE_ENV !== "production"; // STUB MODE

    const expected = crypto
      .createHmac("sha256", keySecret)
      .update(`${params.orderId}|${params.paymentId}`)
      .digest("hex");
    return expected === params.signature;
  }

  /**
   * Verifies the signature on an incoming webhook, using the separate webhook
   * secret. In stub mode (no webhook secret) this always returns true.
   */
  verifyWebhookSignature(rawBody: string, signature: string): boolean {
    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!webhookSecret) return process.env.NODE_ENV !== "production"; // STUB MODE

    const expected = crypto.createHmac("sha256", webhookSecret).update(rawBody).digest("hex");
    return expected === signature;
  }
}
