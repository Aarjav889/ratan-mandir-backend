import type { Response } from "express";

// NOTE: Express maxAge is in milliseconds (Next.js used seconds).
export function setSessionCookie(res: Response, name: string, token: string, maxAgeSeconds: number) {
  res.cookie(name, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: maxAgeSeconds * 1000,
  });
}

export function clearSessionCookie(res: Response, name: string) {
  res.cookie(name, "", { path: "/", maxAge: 0 });
}
