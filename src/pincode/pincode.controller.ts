import { Controller, Get, Param } from "@nestjs/common";
import { notFound } from "../common/zod";
import { PincodeService } from "./pincode.service";

@Controller("pincode")
export class PincodeController {
  constructor(private readonly pincodes: PincodeService) {}

  @Get(":pin")
  async lookup(@Param("pin") pin: string) {
    const place = await this.pincodes.lookup(pin);
    if (!place) throw notFound("Pincode");
    return { pincode: place.pincode, city: place.city, district: place.district, state: place.state };
  }
}
