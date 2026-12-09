import { HttpException } from "@nestjs/common";
import type { ZodError, ZodTypeAny, z } from "zod";

/**
 * Validates `data` with zod. On failure throws an HttpException whose body and
 * status are chosen per route, to preserve each old handler's exact error shape.
 */
export function parseOrThrow<S extends ZodTypeAny>(
  schema: S,
  data: unknown,
  onError: (error: ZodError) => { status: number; body: object }
): z.infer<S> {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    const { status, body } = onError(parsed.error);
    throw new HttpException(body, status);
  }
  return parsed.data;
}

export const unauthorized = () => new HttpException({ error: "Unauthorized" }, 401);
export const notFound = (what: string) => new HttpException({ error: `${what} not found` }, 404);
