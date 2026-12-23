import { Injectable } from "@nestjs/common";
import { SignJWT, jwtVerify } from "jose";

export const ADMIN_COOKIE = "admin_session";
export const CUSTOMER_COOKIE = "customer_session";
export const ADMIN_MAX_AGE = 60 * 60 * 24 * 7;
export const CUSTOMER_MAX_AGE = 60 * 60 * 24 * 30;

export type AdminSessionPayload = { role: "admin"; adminId: string; email: string };
export type CustomerSessionPayload = { role: "customer"; customerId: string; email?: string };
export type SessionPayload = AdminSessionPayload | CustomerSessionPayload;

@Injectable()
export class SessionService {
  private readonly secret: Uint8Array;

  constructor() {
    // Hard-fail: an insecure default would make every session forgeable.
    if (!process.env.SESSION_SECRET) {
      throw new Error("SESSION_SECRET environment variable is not set.");
    }
    this.secret = new TextEncoder().encode(process.env.SESSION_SECRET);
  }

  signAdmin(payload: Omit<AdminSessionPayload, "role">): Promise<string> {
    return new SignJWT({ role: "admin", ...payload })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime("7d")
      .sign(this.secret);
  }

  signCustomer(payload: Omit<CustomerSessionPayload, "role">): Promise<string> {
    return new SignJWT({ role: "customer", ...payload })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime("30d")
      .sign(this.secret);
  }

  async verify(token: string): Promise<SessionPayload | null> {
    try {
      const { payload } = await jwtVerify(token, this.secret);
      if (payload.role === "admin" && typeof payload.adminId === "string" && typeof payload.email === "string") {
        return { role: "admin", adminId: payload.adminId, email: payload.email };
      }
      if (payload.role === "customer" && typeof payload.customerId === "string") {
        // Tokens issued before phone login carry an email; new ones only have customerId.
        return {
          role: "customer",
          customerId: payload.customerId,
          ...(typeof payload.email === "string" ? { email: payload.email } : {}),
        };
      }
      return null;
    } catch {
      return null;
    }
  }
}
