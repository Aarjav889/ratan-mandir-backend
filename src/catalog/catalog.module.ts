import { Module } from "@nestjs/common";
import { CatalogController } from "./catalog.controller";
import { CatalogService } from "./catalog.service";
import { RatingsService } from "./ratings.service";

@Module({ controllers: [CatalogController], providers: [CatalogService, RatingsService] })
export class CatalogModule {}
