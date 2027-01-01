import { Injectable } from "@nestjs/common";

const BASE_URL = "https://apiv2.shiprocket.in/v1/external";
// Tokens last 10 days; renew a day early.
const TOKEN_TTL_MS = 9 * 24 * 3600_000;
// After a failed login, wait before trying again so bad credentials can't lock the account.
const LOGIN_BACKOFF_MS = 5 * 60_000;
const TIMEOUT_MS = 10_000;

/** The message is safe to show to an admin. */
export class ShiprocketError extends Error {}

export interface ShiprocketOrderResult {
  order_id?: number | string;
  shipment_id?: number | string;
  awb_code?: string | null;
  courier_name?: string | null;
}

@Injectable()
export class ShiprocketService {
  private token: { value: string; expiresAt: number } | null = null;
  private blockedUntil = 0;

  isConfigured() {
    return Boolean(process.env.SHIPROCKET_EMAIL && process.env.SHIPROCKET_PASSWORD);
  }

  private async send(path: string, init: RequestInit, timeoutMs: number) {
    try {
      const res = await fetch(`${BASE_URL}${path}`, { ...init, signal: AbortSignal.timeout(timeoutMs) });
      const body = (await res.json().catch(() => ({}))) as Record<string, any>;
      return { res, body };
    } catch {
      throw new ShiprocketError("Could not reach Shiprocket. Please try again.");
    }
  }

  /** Logs in with the API user. `force` skips the cache and the back-off (admin "Test connection"). */
  async login(force = false, timeoutMs = TIMEOUT_MS): Promise<string> {
    if (!this.isConfigured()) throw new ShiprocketError("SHIPROCKET_EMAIL / SHIPROCKET_PASSWORD are not set.");
    if (!force) {
      if (this.token && Date.now() < this.token.expiresAt) return this.token.value;
      if (Date.now() < this.blockedUntil) throw new ShiprocketError("Shiprocket login failed recently. Try again shortly.");
    }
    const { res, body } = await this.send(
      "/auth/login",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: process.env.SHIPROCKET_EMAIL, password: process.env.SHIPROCKET_PASSWORD }),
      },
      timeoutMs
    );
    if (!res.ok || typeof body.token !== "string") {
      this.blockedUntil = Date.now() + LOGIN_BACKOFF_MS;
      throw new ShiprocketError(`Shiprocket rejected the login: ${body.message ?? res.status}`);
    }
    this.blockedUntil = 0;
    this.token = { value: body.token, expiresAt: Date.now() + TOKEN_TTL_MS };
    return body.token;
  }

  private async request(path: string, init: { method?: string; body?: unknown } = {}, timeoutMs = TIMEOUT_MS) {
    const call = async () =>
      this.send(
        path,
        {
          method: init.method ?? "GET",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${await this.login(false, timeoutMs)}` },
          body: init.body === undefined ? undefined : JSON.stringify(init.body),
        },
        timeoutMs
      );
    let { res, body } = await call();
    if (res.status === 401) {
      this.token = null; // expired or revoked early
      ({ res, body } = await call());
    }
    if (!res.ok) {
      const detail = body.errors ? Object.values(body.errors).flat().join(" ") : "";
      throw new ShiprocketError(`Shiprocket: ${body.message ?? res.status} ${detail}`.trim());
    }
    return body;
  }

  /** Books the order in Shiprocket. Courier and AWB are still chosen in their panel. */
  async createOrder(payload: Record<string, unknown>): Promise<ShiprocketOrderResult> {
    const body = await this.request("/orders/create/adhoc", { method: "POST", body: payload });
    // Some rejections (e.g. unknown pickup location) come back as 200 with only a message.
    if (!body.shipment_id) throw new ShiprocketError(`Shiprocket did not create the shipment: ${body.message ?? "unknown reason"}`);
    return body;
  }

  /** Transit days each available courier quotes for a prepaid parcel. */
  async transitDays(pickupPincode: string, deliveryPincode: string): Promise<number[]> {
    const query = new URLSearchParams({
      pickup_postcode: pickupPincode,
      delivery_postcode: deliveryPincode,
      weight: "0.5",
      cod: "0",
    });
    // Shoppers are waiting on this one, so give up sooner.
    const body = await this.request(`/courier/serviceability/?${query}`, {}, 4_000);
    const couriers: { estimated_delivery_days?: unknown }[] = body.data?.available_courier_companies ?? [];
    return couriers
      .map((c) => Number(c.estimated_delivery_days))
      .filter((n) => Number.isFinite(n) && n > 0)
      .sort((a, b) => a - b);
  }
}
