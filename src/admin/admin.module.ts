import { Module } from "@nestjs/common";
import { AdminAuthController } from "./admin-auth.controller";
import { AdminProductsController } from "./admin-products.controller";
import { AdminOrdersController } from "./admin-orders.controller";
import { AdminOpsController } from "./admin-ops.controller";
import { AdminCustomCategoriesController } from "./admin-custom-categories.controller";
import { AdminJournalController } from "./admin-journal.controller";
import { CourierWebhookController } from "./courier-webhook.controller";
import { AdminDashboardService } from "./admin-dashboard.service";

@Module({
  controllers: [AdminAuthController, AdminProductsController, AdminOrdersController, AdminOpsController, AdminCustomCategoriesController, AdminJournalController, CourierWebhookController],
  providers: [AdminDashboardService],
})
export class AdminModule {}
