import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import cookieParser from "cookie-parser";
import { AppModule } from "./app.module";
import { ApiExceptionFilter } from "./common/api-exception.filter";

// Local dev: load .env if present (on Render the variables are injected).
try {
  process.loadEnvFile();
} catch {
  /* no .env file */
}

async function bootstrap() {
  // rawBody: the Razorpay webhook signature is computed over the exact bytes.
  const app = await NestFactory.create(AppModule, { rawBody: true });
  app.setGlobalPrefix("api");
  app.use(cookieParser());
  // One line per API request in THIS terminal (the frontend terminal only logs
  // page and image requests; /api calls are forwarded here).
  app.use((req: any, res: any, next: () => void) => {
    const started = Date.now();
    res.on("finish", () => console.log(`${req.method} ${req.originalUrl} ${res.statusCode} ${Date.now() - started}ms`));
    next();
  });
  app.useGlobalFilters(new ApiExceptionFilter());
  // Browsers reach the API through the frontend's /api rewrite (same origin),
  // so CORS is not needed.
  const port = Number(process.env.PORT ?? 4000);
  await app.listen(port, "0.0.0.0");
  console.log(`API listening on :${port}`);
}
bootstrap();
