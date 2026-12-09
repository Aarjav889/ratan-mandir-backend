import { Global, Module } from "@nestjs/common";
import { PaymentsController } from "./payments.controller";
import { RazorpayService } from "./razorpay.service";

@Global()
@Module({
  controllers: [PaymentsController],
  providers: [RazorpayService],
  exports: [RazorpayService],
})
export class PaymentsModule {}
