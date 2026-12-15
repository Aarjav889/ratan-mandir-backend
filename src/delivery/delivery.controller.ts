import { Controller, Get, Query } from "@nestjs/common";
import { notFound } from "../common/zod";
import { DeliveryService } from "./delivery.service";

@Controller("delivery")
export class DeliveryController {
  constructor(private readonly delivery: DeliveryService) {}

  @Get("estimate")
  async estimate(@Query("pincode") pincode = "") {
    const estimate = await this.delivery.estimate(pincode);
    if (!estimate) throw notFound("Pincode");
    return { estimate };
  }
}
