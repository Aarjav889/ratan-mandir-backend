import { Global, Module } from "@nestjs/common";
import { OrderEmailService } from "./order-email.service";

@Global()
@Module({ providers: [OrderEmailService], exports: [OrderEmailService] })
export class MailModule {}
