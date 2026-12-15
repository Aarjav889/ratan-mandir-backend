import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";

export const PINCODE_RE = /^[1-9]\d{5}$/;

@Injectable()
export class PincodeService {
  constructor(private readonly prisma: PrismaService) {}

  /** Returns the place for a 6-digit Indian pincode, or null if it's malformed or unknown. */
  async lookup(pincode: string) {
    const pin = pincode.trim();
    if (!PINCODE_RE.test(pin)) return null;
    return this.prisma.pincode.findUnique({ where: { pincode: pin } });
  }
}
