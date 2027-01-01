import { Injectable } from "@nestjs/common";
import { PincodeService } from "../pincode/pincode.service";
import { ShiprocketService } from "../shiprocket/shiprocket.service";

export interface DeliveryEstimate {
  pincode: string;
  city: string;
  state: string;
  minDays: number;
  maxDays: number;
  /** ISO dates (yyyy-mm-dd) of the earliest / latest expected delivery. */
  earliest: string;
  latest: string;
  /** "courier" = from Shiprocket, in calendar days; "default" = flat estimate, in working days. */
  source: "default" | "courier";
}

/** Flat estimate used when Shiprocket is not set up or gives no answer. */
const DEFAULT_MIN_DAYS = 5;
const DEFAULT_MAX_DAYS = 9;
/** Days to pack and hand over, added to the courier's transit time. */
const DISPATCH_DAYS = 1;
/** The store's own pincode, unless SHIPROCKET_PICKUP_PINCODE says otherwise. */
const STORE_PINCODE = "452018";
const CACHE_MS = 6 * 3600_000;
const FAILURE_CACHE_MS = 5 * 60_000;

function addDays(from: Date, days: number): Date {
  return new Date(from.getTime() + days * 24 * 3600_000);
}

/** Adds working days (Mon-Sat; Sundays skipped) to a date. */
function addWorkingDays(from: Date, days: number): Date {
  const d = new Date(from);
  let left = days;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (d.getUTCDay() !== 0) left--;
  }
  return d;
}

@Injectable()
export class DeliveryService {
  private readonly cache = new Map<string, { range: [number, number] | null; expiresAt: number }>();

  constructor(
    private readonly pincodes: PincodeService,
    private readonly shiprocket: ShiprocketService
  ) {}

  /** [fastest, typical] delivery days from the couriers, or null to use the flat estimate. */
  private async courierRange(pincode: string): Promise<[number, number] | null> {
    if (!this.shiprocket.isConfigured()) return null;
    const hit = this.cache.get(pincode);
    if (hit && Date.now() < hit.expiresAt) return hit.range;

    let range: [number, number] | null = null;
    let ttl = CACHE_MS;
    try {
      const days = await this.shiprocket.transitDays(process.env.SHIPROCKET_PICKUP_PINCODE || STORE_PINCODE, pincode);
      // The median as the upper end, so one very slow courier doesn't stretch the promise.
      if (days.length) range = [days[0] + DISPATCH_DAYS, days[Math.floor(days.length / 2)] + DISPATCH_DAYS];
    } catch (error) {
      ttl = FAILURE_CACHE_MS;
      console.error("Courier estimate failed", (error as Error).message);
    }
    this.cache.set(pincode, { range, expiresAt: Date.now() + ttl });
    return range;
  }

  /** The ONLY place that decides delivery time. */
  async estimate(pincode: string): Promise<DeliveryEstimate | null> {
    const place = await this.pincodes.lookup(pincode);
    if (!place) return null;

    const range = await this.courierRange(place.pincode);
    const [minDays, maxDays] = range ?? [DEFAULT_MIN_DAYS, DEFAULT_MAX_DAYS];
    const add = range ? addDays : addWorkingDays;
    const now = new Date();
    return {
      pincode: place.pincode,
      city: place.city,
      state: place.state,
      minDays,
      maxDays,
      earliest: add(now, minDays).toISOString().slice(0, 10),
      latest: add(now, maxDays).toISOString().slice(0, 10),
      source: range ? "courier" : "default",
    };
  }
}
