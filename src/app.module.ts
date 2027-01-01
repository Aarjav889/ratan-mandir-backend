import { Module } from "@nestjs/common";
import { PrismaModule } from "./prisma/prisma.module";
import { AuthModule } from "./auth/auth.module";
import { AccountModule } from "./account/account.module";
import { OtpModule } from "./otp/otp.module";
import { AdminModule } from "./admin/admin.module";
import { CatalogModule } from "./catalog/catalog.module";
import { CouponsModule } from "./coupons/coupons.module";
import { PaymentsModule } from "./payments/payments.module";
import { CheckoutModule } from "./checkout/checkout.module";
import { BannersModule } from "./banners/banners.module";
import { StorageModule } from "./storage/storage.module";
import { InvoicesModule } from "./invoices/invoices.module";
import { OrdersModule } from "./orders/orders.module";
import { PincodeModule } from "./pincode/pincode.module";
import { JournalModule } from "./journal/journal.module";
import { ShiprocketModule } from "./shiprocket/shiprocket.module";
import { MailModule } from "./mail/mail.module";
import { DeliveryModule } from "./delivery/delivery.module";

@Module({
  imports: [
    PrismaModule,
    AuthModule,
    AccountModule,
    OtpModule,
    AdminModule,
    CatalogModule,
    CouponsModule,
    PaymentsModule,
    CheckoutModule,
    BannersModule,
    StorageModule,
    InvoicesModule,
    OrdersModule,
    PincodeModule,
    ShiprocketModule,
    MailModule,
    DeliveryModule,
    JournalModule,
  ],
})
export class AppModule {}
