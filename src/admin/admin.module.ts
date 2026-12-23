import { Module } from "@nestjs/common";
import { AdminAuthController } from "./admin-auth.controller";
import { AdminProductsController } from "./admin-products.controller";
import { AdminOrdersController } from "./admin-orders.controller";
import { AdminDashboardService } from "./admin-dashboard.service";

@Module({
  controllers: [AdminAuthController, AdminProductsController, AdminOrdersController],
  providers: [AdminDashboardService],
})
export class AdminModule {}
