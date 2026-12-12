export type VehicleCategory = "TRACTOR" | "TIPPER";

export type MaterialPricingType = "VARIABLE" | "FIXED";

export type PricingUnit = "FT3" | "LOAD";

export interface MaterialVehiclePriceDto {
  vehicleCategory: VehicleCategory;
  pricingUnit: PricingUnit;
  pricePerFt3: string | null;
  pricePerLoad: string | null;
  version: number;
  updatedAt: string;
}

export interface MaterialCatalogItem {
  id: number;
  code: string;
  name: string;
  unit: string;
  pricingUnit: PricingUnit;
  currentUnitPrice: string;
  isActive: boolean;
  pricingType: MaterialPricingType;
  fixedPriceInitialized: boolean;
  fixedPriceInitializedByUserId: string | null;
  fixedPriceInitializedAt: string | null;
  version: number;
  updatedAt: string;
  vehiclePrices?: Record<VehicleCategory, MaterialVehiclePriceDto | null>;
  tractorPricePerFt3?: string | null;
  tipperPricePerFt3?: string | null;
  tractorPricePerLoad?: string | null;
  tipperPricePerLoad?: string | null;
}

export interface MaterialRow {
  id: number;
  code: string;
  name: string;
  unit: string;
  current_unit_price: string;
  is_active: boolean;
  pricing_type?: MaterialPricingType;
  fixed_price_initialized?: boolean;
  fixed_price_initialized_by_user_id?: string | null;
  fixed_price_initialized_at?: Date | null;
  version: number;
  updated_at: Date;
  vehicle_prices?:
    | Array<{
        vehicleCategory: VehicleCategory;
        pricePerFt3: string | null;
        pricePerLoad?: string | null;
        version: number;
        updatedAt: string;
      }>
    | string;
}

export interface MaterialVehiclePriceRow {
  id: number;
  material_id: number;
  vehicle_category: VehicleCategory;
  price_per_ft3: string | null;
  price_per_load?: string | null;
  version: number;
  created_at: Date;
  updated_at: Date;
  material_name?: string;
  material_code?: string;
  material_is_active?: boolean;
  material_version?: number;
  material_pricing_type?: MaterialPricingType;
  material_fixed_price_initialized?: boolean;
}

export interface MaterialVehiclePriceHistoryDto {
  id: number;
  materialId: number;
  materialCode: string;
  materialName: string;
  vehicleCategory: VehicleCategory;
  pricingUnit: PricingUnit;
  oldPrice: string | null;
  newPrice: string;
  oldVersion: number | null;
  newVersion: number;
  changedByUserId: string;
  changedByUsername: string;
  changedByName: string;
  changedByRole: string;
  reason: string;
  createdAt: string;
}

export interface MaterialVehiclePriceHistoryRow {
  id: string | number;
  material_id: number;
  material_code: string;
  material_name: string;
  vehicle_category: VehicleCategory;
  pricing_unit?: PricingUnit;
  old_price_per_ft3: string | null;
  new_price_per_ft3: string | null;
  old_price_per_load?: string | null;
  new_price_per_load?: string | null;
  old_version: number | null;
  new_version: number;
  changed_by_user_id: string;
  changed_by_username: string;
  changed_by_name: string;
  changed_by_role: string;
  reason: string;
  created_at: Date;
}

export interface MaterialPriceHistoryDto {
  id: number;
  materialId: number;
  materialCode: string;
  materialName: string;
  pricingUnit?: PricingUnit;
  oldPrice: string | null;
  newPrice: string;
  changedByUserId: string;
  changedByUsername: string;
  changedByName: string;
  changedByRole: string;
  reason: string;
  createdAt: string;
  vehicleCategory?: VehicleCategory | null;
  oldVersion?: number | null;
  newVersion?: number | null;
}

export interface MaterialPriceHistoryRow {
  id: string | number;
  material_id: number;
  material_code: string;
  material_name: string;
  old_price: string;
  new_price: string;
  changed_by_user_id: string;
  changed_by_username: string;
  changed_by_name: string;
  changed_by_role: string;
  reason: string;
  created_at: Date;
  vehicle_category?: VehicleCategory | null;
  old_version?: number | null;
  new_version?: number | null;
}

export interface MaterialPriceHistoryFilters {
  materialId?: number;
  vehicleCategory?: VehicleCategory | "ALL";
  userId?: string;
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
}

export interface CreateMaterialInput {
  name: string;
  code: string;
  tractorPricePerFt3: string | number;
  tipperPricePerFt3: string | number;
}

export interface UpdateMaterialPriceInput {
  materialId: number;
  vehicleCategory?: VehicleCategory;
  pricingUnit?: PricingUnit;
  newPrice?: string | number;
  newLoadPrice?: string | number;
  reason: string;
  expectedVersion: number;
  isActive?: boolean;
}

export interface UpdateMaterialStatusInput {
  materialId: number;
  isActive: boolean;
  expectedVersion: number;
  reason?: string;
}

export interface InitializeFixedMaterialInput {
  materialId: number;
  tractorPricePerLoad: string | number;
  tipperPricePerLoad: string | number;
  reason: string;
  activate?: boolean;
  expectedMaterialVersion?: number;
  expectedTractorVersion?: number;
  expectedTipperVersion?: number;
}

export interface MaterialActivityFilters {
  materialId?: number;
  action?: string;
  userId?: string;
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
}

export interface MaterialActivityRow {
  id: string | number;
  user_id: string | null;
  username: string | null;
  full_name: string | null;
  role: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  details: Record<string, unknown> | null;
  ip_address: string | null;
  created_at: Date;
}

export interface MaterialActivityDto {
  id: number;
  userId: string | null;
  username: string | null;
  fullName: string | null;
  role: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  details: Record<string, unknown>;
  ipAddress: string | null;
  createdAt: string;
}
