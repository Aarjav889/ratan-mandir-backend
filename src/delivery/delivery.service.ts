import { Injectable } from "@nestjs/common";
import { PincodeService } from "../pincode/pincode.service";

export interface DeliveryEstimate {
  pincode: string;
  city: string;
  state: string;
  minDays: number;
  maxDays: number;
  /** ISO dates (yyyy-mm-dd) of the earliest / latest expected delivery. */
  earliest: string;
  latest: string;
  /** "default" = flat estimate; becomes "courier" once a shipping API is wired in. */
  source: "default" | "courier";
}

/** Flat estimate used until a courier API is integrated. Change these two numbers to retune it. */
const DEFAULT_MIN_DAYS = 5;
const DEFAULT_MAX_DAYS = 9;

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
  constructor(private readonly pincodes: PincodeService) {}

  /**
   * The ONLY place that decides delivery time. To use a courier API
   * (Shiprocket, Delhivery, ...), call it here with the destination pincode
   * and map its answer to minDays/maxDays, setting source: "courier".
   */
  async estimate(pincode: string): Promise<DeliveryEstimate | null> {
    const place = await this.pincodes.lookup(pincode);
    if (!place) return null;

    const minDays = DEFAULT_MIN_DAYS;
    const maxDays = DEFAULT_MAX_DAYS;
    const now = new Date();
    return {
      pincode: place.pincode,
      city: place.city,
      state: place.state,
      minDays,
      maxDays,
      earliest: addWorkingDays(now, minDays).toISOString().slice(0, 10),
      latest: addWorkingDays(now, maxDays).toISOString().slice(0, 10),
      source: "default",
    };
  }
}
