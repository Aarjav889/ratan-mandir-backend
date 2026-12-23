import { Global, Module } from "@nestjs/common";
import { OTP_SENDERS } from "./otp-sender";
import { WhatsAppSender } from "./whatsapp-sender";
import { SenderEmailSender } from "./sender-email";
import { OtpService } from "./otp.service";

@Global()
@Module({
  providers: [
    WhatsAppSender,
    SenderEmailSender,
    { provide: OTP_SENDERS, useFactory: (w: WhatsAppSender, b: SenderEmailSender) => [w, b], inject: [WhatsAppSender, SenderEmailSender] },
    OtpService,
  ],
  exports: [OtpService],
})
export class OtpModule {}
