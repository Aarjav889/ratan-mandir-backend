import { OtpChannel } from "@prisma/client";

/** A channel-specific way to deliver a code. Swap providers by adding another class. */
export interface OtpSender {
  readonly channel: OtpChannel;
  send(to: string, code: string, ttlMinutes: number): Promise<void>;
}

export const OTP_SENDERS = Symbol("OTP_SENDERS");

/** Thrown when the provider rejects or is unreachable. */
export class OtpDeliveryError extends Error {}

/** Dev-only fallback when provider keys are missing. Never used in production. */
export function devLog(channel: string, to: string, code: string) {
  console.log(`[OTP dev stub] ${channel} -> ${to}: ${code}`);
}
