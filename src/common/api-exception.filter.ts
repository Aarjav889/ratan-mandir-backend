import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from "@nestjs/common";
import type { Response } from "express";

/**
 * Keeps error bodies identical to the old Next.js route handlers: `{ error, ... }`.
 * Exceptions thrown with an explicit object body pass through untouched;
 * Nest's own (statusCode/message) bodies are mapped to `{ error: message }`.
 */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === "object" && body !== null && !("statusCode" in body)) {
        return res.status(status).json(body);
      }
      const message =
        typeof body === "string"
          ? body
          : Array.isArray((body as any).message)
            ? (body as any).message[0]
            : (body as any).message;
      return res.status(status).json({ error: message ?? "Request failed" });
    }

    console.error(exception);
    return res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({ error: "Internal server error" });
  }
}
