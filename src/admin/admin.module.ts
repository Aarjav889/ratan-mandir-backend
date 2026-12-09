import { Module } from "@nestjs/common";
import { AdminAuthController } from "./admin-auth.controller";
import { AdminProductsController } from "./admin-products.controller";
import { AdminOrdersController } from "./admin-orders.controller";

@Module({ controllers: [AdminAuthController, AdminProductsController, AdminOrdersController] })
export class AdminModule {}
