import { Global, Module } from "@nestjs/common";
import { SessionService } from "./session.service";
import { PasswordService } from "./password.service";
import { AdminGuard, CustomerGuard } from "./guards";

@Global()
@Module({
  providers: [SessionService, PasswordService, AdminGuard, CustomerGuard],
  exports: [SessionService, PasswordService, AdminGuard, CustomerGuard],
})
export class AuthModule {}
