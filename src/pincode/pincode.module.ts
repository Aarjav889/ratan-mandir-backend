import { Global, Module } from "@nestjs/common";
import { PincodeController } from "./pincode.controller";
import { PincodeService } from "./pincode.service";

@Global()
@Module({ controllers: [PincodeController], providers: [PincodeService], exports: [PincodeService] })
export class PincodeModule {}
