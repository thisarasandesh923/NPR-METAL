import type { Pool, PoolClient } from "pg";
import type {
  MaterialActivityFilters,
  MaterialActivityRow,
  MaterialPriceHistoryFilters,
  MaterialPriceHistoryRow,
  MaterialRow,
  MaterialVehiclePriceHistoryRow,
  MaterialVehiclePriceRow,
  VehicleCategory,
} from "./materials.types.js";

export type DbClient = Pool | PoolClient;

export interface MaterialWithVehiclePriceRow extends MaterialRow {
  vehicle_category?: VehicleCategory;
  price_per_ft3?: string | null;
  price_per_load?: string | null;
  vehicle_price_version?: number;
}

export async function listMaterials(
  client: DbClient,
  includeInactive = false
): Promise<MaterialRow[]> {
  const whereSql = includeInactive ? "" : "WHERE m.is_active = true";
  const result = await client.query<MaterialRow>(
    `SELECT
       m.id,
       m.code,
       m.name,
       m.unit,
       m.current_unit_price::text AS current_unit_price,
       m.is_active,
       m.pricing_type,
       m.fixed_price_initialized,
       m.fixed_price_initialized_by_user_id,
       m.fixed_price_initialized_at,
       m.version,
       m.updated_at,
       COALESCE(
         json_agg(
           json_build_object(
             'vehicleCategory', mvp.vehicle_category,
             'pricePerFt3', CASE WHEN m.pricing_type = 'FIXED' THEN NULL ELSE mvp.price_per_ft3::text END,
             'pricePerLoad', mvp.price_per_load::text,
             'version', mvp.version,
             'updatedAt', mvp.updated_at
           )
         ) FILTER (WHERE mvp.id IS NOT NULL),
         '[]'::json
       ) AS vehicle_prices
     FROM public.materials m
     LEFT JOIN public.material_vehicle_prices mvp ON mvp.material_id = m.id
     ${whereSql}
     GROUP BY
       m.id,
       m.code,
       m.name,
       m.unit,
       m.current_unit_price,
       m.is_active,
       m.pricing_type,
       m.fixed_price_initialized,
       m.fixed_price_initialized_by_user_id,
       m.fixed_price_initialized_at,
       m.version,
       m.updated_at
     ORDER BY m.id ASC`
  );
  return result.rows;
}

export async function listActiveMaterials(
  client: DbClient
): Promise<MaterialRow[]> {
  return listMaterials(client, false);
}

export async function findActiveMaterialsByIds(
  client: DbClient,
  materialIds: number[]
): Promise<MaterialRow[]> {
  if (materialIds.length === 0) {
    return [];
  }
  const result = await client.query<MaterialRow>(
    `SELECT
       id,
       code,
       name,
       unit,
       current_unit_price::text AS current_unit_price,
       is_active,
       pricing_type,
       fixed_price_initialized,
       fixed_price_initialized_by_user_id,
       fixed_price_initialized_at,
       version,
       updated_at
     FROM public.materials
     WHERE id = ANY($1::int[]) AND is_active = true`,
    [materialIds]
  );
  return result.rows;
}

export async function findActiveMaterialsWithVehiclePrices(
  client: DbClient,
  materialIds: number[],
  vehicleCategory: VehicleCategory
): Promise<MaterialWithVehiclePriceRow[]> {
  if (materialIds.length === 0) {
    return [];
  }
  const result = await client.query<MaterialWithVehiclePriceRow>(
    `SELECT
       m.id,
       m.code,
       m.name,
       m.unit,
       m.current_unit_price::text AS current_unit_price,
       m.is_active,
       m.pricing_type,
       m.fixed_price_initialized,
       m.version,
       m.updated_at,
       mvp.vehicle_category,
       mvp.price_per_ft3::text AS price_per_ft3,
       mvp.price_per_load::text AS price_per_load,
       mvp.version AS vehicle_price_version
     FROM public.materials m
     LEFT JOIN public.material_vehicle_prices mvp
       ON mvp.material_id = m.id AND mvp.vehicle_category = $2
     WHERE m.id = ANY($1::int[]) AND m.is_active = true`,
    [materialIds, vehicleCategory]
  );
  return result.rows;
}

export async function findActiveMaterialsWithAllVehiclePrices(
  client: DbClient,
  materialIds: number[],
  vehicleCategories: VehicleCategory[]
): Promise<MaterialWithVehiclePriceRow[]> {
  if (materialIds.length === 0 || vehicleCategories.length === 0) {
    return [];
  }
  const sortedIds = [...new Set(materialIds)].sort((a, b) => a - b);
  const sortedCategories = [...new Set(vehicleCategories)].sort();
  const result = await client.query<MaterialWithVehiclePriceRow>(
    `SELECT
       m.id,
       m.code,
       m.name,
       m.unit,
       m.current_unit_price::text AS current_unit_price,
       m.is_active,
       m.pricing_type,
       m.fixed_price_initialized,
       m.version,
       m.updated_at,
       mvp.vehicle_category,
       mvp.price_per_ft3::text AS price_per_ft3,
       mvp.price_per_load::text AS price_per_load,
       mvp.version AS vehicle_price_version
     FROM public.materials m
     LEFT JOIN public.material_vehicle_prices mvp
       ON mvp.material_id = m.id AND mvp.vehicle_category = ANY($2::text[])
     WHERE m.id = ANY($1::int[]) AND m.is_active = true
     ORDER BY m.id ASC, mvp.vehicle_category ASC`,
    [sortedIds, sortedCategories]
  );
  return result.rows;
}

export interface BillingMaterialVehiclePair {
  materialId: number;
  vehicleCategory: VehicleCategory;
}

export async function lockMaterialVehicleRatesForBilling(
  client: DbClient,
  materialIds: number[],
  vehicleCategories: VehicleCategory[],
  options: {
    requireLocks?: boolean;
    exactPairs?: BillingMaterialVehiclePair[];
  } = {}
): Promise<void> {

  const requireLocks = options.requireLocks === true;

  const rawPairs: BillingMaterialVehiclePair[] = options.exactPairs
    ? options.exactPairs
    : materialIds.flatMap((materialId) =>
        vehicleCategories.map((vehicleCategory) => ({
          materialId,
          vehicleCategory,
        }))
      );

  const uniquePairMap = new Map<string, BillingMaterialVehiclePair>();
  for (const pair of rawPairs) {
    uniquePairMap.set(`${pair.materialId}:${pair.vehicleCategory}`, pair);
  }

  const sortedPairs = [...uniquePairMap.values()].sort((a, b) =>
    a.materialId !== b.materialId
      ? a.materialId - b.materialId
      : a.vehicleCategory.localeCompare(b.vehicleCategory)
  );

  const sortedIds = [
    ...new Set(
      options.exactPairs
        ? sortedPairs.map((pair) => pair.materialId)
        : materialIds
    ),
  ].sort((a, b) => a - b);

  const sortedCategories = [
    ...new Set(
      options.exactPairs
        ? sortedPairs.map((pair) => pair.vehicleCategory)
        : vehicleCategories
    ),
  ].sort();

  if (sortedIds.length === 0 || sortedCategories.length === 0 || sortedPairs.length === 0) {
    if (requireLocks) {
      throw new Error(
        "Billing lock request requires materials and vehicle categories."
      );
    }

    return;
  }

  if (!requireLocks) {
    const privRes = await client.query<{
      can_lock: boolean;
    }>(
      `SELECT (
         (
           has_table_privilege('public.materials', 'UPDATE')
           OR has_any_column_privilege('public.materials', 'UPDATE')
         )
         AND (
           has_table_privilege('public.material_vehicle_prices', 'UPDATE')
           OR has_any_column_privilege('public.material_vehicle_prices', 'UPDATE')
         )
       ) AS can_lock`
    );

    if (!privRes.rows[0]?.can_lock) {
      // Temporary legacy compatibility for non-strict callers.
      // Strict durable issuance (requireLocks: true) never skips locks.
      return;
    }
  }

  // Lock parent materials first in ascending ID order.
  const materialLocks = await client.query<{
    id: number;
  }>(
    `SELECT mat_lock.id
     FROM public.materials AS mat_lock
     WHERE mat_lock.id = ANY($1::int[])
     ORDER BY mat_lock.id ASC
     FOR SHARE`,
    [sortedIds]
  );

  if (requireLocks && materialLocks.rows.length !== sortedIds.length) {
    throw new Error(
      "Unable to lock every requested billing material."
    );
  }

  // Lock exact (material_id, vehicle_category) pairs second in ascending order.
  const pairMaterialIds = sortedPairs.map((p) => p.materialId);
  const pairCategories = sortedPairs.map((p) => p.vehicleCategory);

  const rateLocks = await client.query<{
    material_id: number;
    vehicle_category: string;
  }>(
    `SELECT mvp_lock.material_id, mvp_lock.vehicle_category
     FROM public.material_vehicle_prices AS mvp_lock
     JOIN UNNEST($1::int[], $2::text[]) AS req(material_id, vehicle_category)
       ON mvp_lock.material_id = req.material_id
      AND mvp_lock.vehicle_category = req.vehicle_category
     ORDER BY
       mvp_lock.material_id ASC,
       mvp_lock.vehicle_category ASC
     FOR SHARE OF mvp_lock`,
    [pairMaterialIds, pairCategories]
  );

  if (requireLocks && rateLocks.rows.length !== sortedPairs.length) {
    throw new Error(
      "Unable to lock every requested material/vehicle rate pair."
    );
  }
}


export async function lockMaterialById(
  client: PoolClient,
  materialId: number
): Promise<MaterialRow | null> {
  const res = await client.query<MaterialRow>(
    `SELECT
       id,
       code,
       name,
       unit,
       current_unit_price::text AS current_unit_price,
       is_active,
       pricing_type,
       fixed_price_initialized,
       fixed_price_initialized_by_user_id,
       fixed_price_initialized_at,
       version,
       updated_at
     FROM public.materials
     WHERE id = $1
     FOR UPDATE`,
    [materialId]
  );
  return res.rows[0] ?? null;
}

export async function lockMaterialVehiclePricesForMaterial(
  client: PoolClient,
  materialId: number
): Promise<MaterialVehiclePriceRow[]> {
  const res = await client.query<MaterialVehiclePriceRow>(
    `SELECT
       mvp.id,
       mvp.material_id,
       mvp.vehicle_category,
       mvp.price_per_ft3::text AS price_per_ft3,
       mvp.price_per_load::text AS price_per_load,
       mvp.version,
       mvp.created_at,
       mvp.updated_at
     FROM public.material_vehicle_prices mvp
     WHERE mvp.material_id = $1
     ORDER BY mvp.vehicle_category ASC
     FOR UPDATE`,
    [materialId]
  );
  return res.rows;
}

export async function lockMaterialVehiclePrice(
  client: PoolClient,
  materialId: number,
  vehicleCategory: VehicleCategory
): Promise<MaterialVehiclePriceRow | null> {
  // Acquire the parent material lock first.
  // Keep lock ordering consistent with invoice issuance,
  // fixed-price initialization and material status updates.
  const material = await lockMaterialById(
    client,
    materialId
  );

  if (!material) {
    return null;
  }

  // Lock the vehicle-specific price only after
  // acquiring the parent material lock.
  const res = await client.query<MaterialVehiclePriceRow>(
    `SELECT
       mvp.id,
       mvp.material_id,
       mvp.vehicle_category,
       mvp.price_per_ft3::text AS price_per_ft3,
       mvp.price_per_load::text AS price_per_load,
       mvp.version,
       mvp.updated_at,
       m.name AS material_name,
       m.code AS material_code,
       m.is_active AS material_is_active,
       m.version AS material_version,
       m.pricing_type AS material_pricing_type,
       m.fixed_price_initialized AS material_fixed_price_initialized
     FROM public.material_vehicle_prices mvp
     JOIN public.materials m
       ON m.id = mvp.material_id
     WHERE mvp.material_id = $1
       AND mvp.vehicle_category = $2
     FOR UPDATE OF mvp`,
    [materialId, vehicleCategory]
  );

  return res.rows[0] ?? null;
}

export async function markFixedMaterialInitialized(
  client: PoolClient,
  params: {
    materialId: number;
    ownerUserId: string;
    expectedMaterialVersion: number;
    isActive: boolean;
  }
): Promise<MaterialRow | null> {
  const res = await client.query<MaterialRow>(
    `UPDATE public.materials
     SET fixed_price_initialized = true,
         fixed_price_initialized_by_user_id = $2,
         fixed_price_initialized_at = NOW(),
         is_active = $4,
         version = version + 1
     WHERE id = $1
       AND pricing_type = 'FIXED'
       AND fixed_price_initialized = false
       AND version = $3
     RETURNING
       id,
       code,
       name,
       unit,
       current_unit_price::text AS current_unit_price,
       is_active,
       pricing_type,
       fixed_price_initialized,
       fixed_price_initialized_by_user_id,
       fixed_price_initialized_at,
       version,
       updated_at`,
    [
      params.materialId,
      params.ownerUserId,
      params.expectedMaterialVersion,
      params.isActive,
    ]
  );
  return res.rows[0] ?? null;
}

export async function updateMaterialPriceRow(
  client: PoolClient,
  params: {
    materialId: number;
    newPrice: string;
    expectedVersion: number;
    isActive?: boolean;
  }
): Promise<MaterialRow | null> {
  const res = await client.query<MaterialRow>(
    `UPDATE public.materials
     SET current_unit_price = $1,
         is_active = COALESCE($4, is_active),
         version = version + 1
     WHERE id = $2 AND version = $3
     RETURNING
       id,
       code,
       name,
       unit,
       current_unit_price::text AS current_unit_price,
       is_active,
       pricing_type,
       fixed_price_initialized,
       fixed_price_initialized_by_user_id,
       fixed_price_initialized_at,
       version,
       updated_at`,
    [
      params.newPrice,
      params.materialId,
      params.expectedVersion,
      params.isActive ?? null,
    ]
  );
  return res.rows[0] ?? null;
}

export async function updateMaterialVehiclePriceRow(
  client: PoolClient,
  params: {
    materialId: number;
    vehicleCategory: VehicleCategory;
    newPrice: string;
    expectedVersion: number;
    pricingUnit?: "FT3" | "LOAD";
  }
): Promise<MaterialVehiclePriceRow | null> {
  const columnName =
    params.pricingUnit === "LOAD" ? "price_per_load" : "price_per_ft3";
  const res = await client.query<MaterialVehiclePriceRow>(
    `UPDATE public.material_vehicle_prices
     SET ${columnName} = $1,
         version = version + 1
     WHERE material_id = $2 AND vehicle_category = $3 AND version = $4
     RETURNING
       id,
       material_id,
       vehicle_category,
       price_per_ft3::text AS price_per_ft3,
       price_per_load::text AS price_per_load,
       version,
       updated_at`,
    [
      params.newPrice,
      params.materialId,
      params.vehicleCategory,
      params.expectedVersion,
    ]
  );
  return res.rows[0] ?? null;
}

export async function findMaterialByNameInsensitive(
  client: PoolClient,
  name: string
): Promise<MaterialRow | null> {
  const res = await client.query<MaterialRow>(
    `SELECT
       id,
       code,
       name,
       unit,
       current_unit_price::text AS current_unit_price,
       is_active,
       pricing_type,
       fixed_price_initialized,
       fixed_price_initialized_by_user_id,
       fixed_price_initialized_at,
       version,
       updated_at
     FROM public.materials
     WHERE LOWER(TRIM(name)) = LOWER(TRIM($1))
     LIMIT 1`,
    [name]
  );
  return res.rows[0] ?? null;
}

export async function findMaterialByCodeInsensitive(
  client: PoolClient,
  code: string
): Promise<MaterialRow | null> {
  const res = await client.query<MaterialRow>(
    `SELECT
       id,
       code,
       name,
       unit,
       current_unit_price::text AS current_unit_price,
       is_active,
       pricing_type,
       fixed_price_initialized,
       fixed_price_initialized_by_user_id,
       fixed_price_initialized_at,
       version,
       updated_at
     FROM public.materials
     WHERE UPPER(TRIM(code)) = UPPER(TRIM($1))
     LIMIT 1`,
    [code]
  );
  return res.rows[0] ?? null;
}

export async function insertMaterialRow(
  client: PoolClient,
  params: {
    code: string;
    name: string;
    isActive?: boolean;
  }
): Promise<MaterialRow> {
  const res = await client.query<MaterialRow>(
    `INSERT INTO public.materials (
       code,
       name,
       unit,
       current_unit_price,
       is_active,
       version
     ) VALUES ($1, $2, 'm³', 0.00, $3, 1)
     RETURNING
       id,
       code,
       name,
       unit,
       current_unit_price::text AS current_unit_price,
       is_active,
       pricing_type,
       fixed_price_initialized,
       fixed_price_initialized_by_user_id,
       fixed_price_initialized_at,
       version,
       updated_at`,
    [params.code, params.name, params.isActive ?? true]
  );
  return res.rows[0];
}

export async function insertMaterialVehiclePriceRow(
  client: PoolClient,
  params: {
    materialId: number;
    vehicleCategory: VehicleCategory;
    pricePerFt3?: string | null;
    pricePerLoad?: string | null;
  }
): Promise<MaterialVehiclePriceRow> {
  const res = await client.query<MaterialVehiclePriceRow>(
    `INSERT INTO public.material_vehicle_prices (
       material_id,
       vehicle_category,
       price_per_ft3,
       price_per_load,
       version
     ) VALUES ($1, $2, $3, $4, 1)
     RETURNING
       id,
       material_id,
       vehicle_category,
       price_per_ft3::text AS price_per_ft3,
       price_per_load::text AS price_per_load,
       version,
       created_at,
       updated_at`,
    [
      params.materialId,
      params.vehicleCategory,
      params.pricePerFt3 ?? null,
      params.pricePerLoad ?? null,
    ]
  );
  return res.rows[0];
}

export async function setMaterialActiveStatus(
  client: PoolClient,
  materialId: number,
  isActive: boolean,
  expectedVersion?: number
): Promise<MaterialRow | null> {
  const hasExpectedVersion = typeof expectedVersion === "number";
  const params: unknown[] = hasExpectedVersion
    ? [isActive, materialId, expectedVersion]
    : [isActive, materialId];
  const versionClause = hasExpectedVersion ? " AND version = $3" : "";

  const res = await client.query<MaterialRow>(
    `UPDATE public.materials
     SET is_active = $1,
         version = version + 1
     WHERE id = $2${versionClause}
     RETURNING
       id,
       code,
       name,
       unit,
       current_unit_price::text AS current_unit_price,
       is_active,
       pricing_type,
       fixed_price_initialized,
       fixed_price_initialized_by_user_id,
       fixed_price_initialized_at,
       version,
       updated_at`,
    params
  );
  return res.rows[0] ?? null;
}

export async function insertMaterialPriceHistory(
  client: PoolClient,
  params: {
    materialId: number;
    oldPrice: string;
    newPrice: string;
    changedByUserId: string;
    reason: string;
  }
): Promise<void> {
  await client.query(
    `INSERT INTO public.material_price_history (
       material_id,
       old_price,
       new_price,
       changed_by_user_id,
       reason
     ) VALUES ($1, $2, $3, $4, $5)`,
    [
      params.materialId,
      params.oldPrice,
      params.newPrice,
      params.changedByUserId,
      params.reason,
    ]
  );
}

export async function insertMaterialVehiclePriceHistory(
  client: PoolClient,
  params: {
    materialId: number;
    vehicleCategory: VehicleCategory;
    pricingUnit?: "FT3" | "LOAD";
    oldPrice: string | null;
    newPrice: string;
    oldVersion: number | null;
    newVersion: number;
    changedByUserId: string;
    reason: string;
  }
): Promise<void> {
  const unit = params.pricingUnit ?? "FT3";
  const oldFt3 = unit === "FT3" ? params.oldPrice : null;
  const newFt3 = unit === "FT3" ? params.newPrice : null;
  const oldLoad = unit === "LOAD" ? params.oldPrice : null;
  const newLoad = unit === "LOAD" ? params.newPrice : null;

  await client.query(
    `INSERT INTO public.material_vehicle_price_history (
       material_id,
       vehicle_category,
       old_price_per_ft3,
       new_price_per_ft3,
       old_version,
       new_version,
       changed_by_user_id,
       reason,
       pricing_unit,
       old_price_per_load,
       new_price_per_load
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      params.materialId,
      params.vehicleCategory,
      oldFt3,
      newFt3,
      params.oldVersion,
      params.newVersion,
      params.changedByUserId,
      params.reason,
      unit,
      oldLoad,
      newLoad,
    ]
  );
}

export async function listMaterialPriceHistory(
  client: DbClient,
  filters?: MaterialPriceHistoryFilters | number,
  limit = 100
): Promise<MaterialPriceHistoryRow[]> {
  const normFilters: MaterialPriceHistoryFilters =
    typeof filters === "number" ? { materialId: filters, limit } : (filters ?? {});

  const params: unknown[] = [];
  const whereClauses: string[] = [];

  if (normFilters.materialId !== undefined) {
    params.push(normFilters.materialId);
    whereClauses.push(`mph.material_id = $${params.length}`);
  }

  if (normFilters.userId !== undefined && normFilters.userId.trim() !== "") {
    const searchVal = normFilters.userId.trim();
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        searchVal
      );
    if (isUuid) {
      params.push(searchVal);
      whereClauses.push(`mph.changed_by_user_id = $${params.length}`);
    } else {
      params.push(`%${searchVal}%`);
      whereClauses.push(
        `(u.username ILIKE $${params.length} OR u.full_name ILIKE $${params.length})`
      );
    }
  }

  if (normFilters.dateFrom !== undefined && normFilters.dateFrom.trim() !== "") {
    params.push(normFilters.dateFrom.trim());
    whereClauses.push(`mph.created_at >= ($${params.length}::date AT TIME ZONE 'Asia/Colombo')`);
  }

  if (normFilters.dateTo !== undefined && normFilters.dateTo.trim() !== "") {
    params.push(normFilters.dateTo.trim());
    whereClauses.push(`mph.created_at < (($${params.length}::date + INTERVAL '1 day') AT TIME ZONE 'Asia/Colombo')`);
  }

  const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";
  const maxLimit = Math.min(Math.max(normFilters.limit ?? limit ?? 100, 1), 200);
  params.push(maxLimit);

  const res = await client.query<MaterialPriceHistoryRow>(
    `SELECT
       mph.id,
       mph.material_id,
       m.code AS material_code,
       m.name AS material_name,
       mph.old_price::text AS old_price,
       mph.new_price::text AS new_price,
       mph.changed_by_user_id,
       u.username AS changed_by_username,
       u.full_name AS changed_by_name,
       u.role AS changed_by_role,
       mph.reason,
       mph.created_at
     FROM public.material_price_history mph
     JOIN public.materials m ON m.id = mph.material_id
     JOIN public.users u ON u.id = mph.changed_by_user_id
     ${whereSql}
     ORDER BY mph.created_at DESC, mph.id DESC
     LIMIT $${params.length}`,
    params
  );
  return res.rows;
}

export async function listMaterialVehiclePriceHistory(
  client: DbClient,
  filters?: MaterialPriceHistoryFilters | number,
  limit = 100
): Promise<MaterialVehiclePriceHistoryRow[]> {
  const normFilters: MaterialPriceHistoryFilters =
    typeof filters === "number" ? { materialId: filters, limit } : (filters ?? {});

  const params: unknown[] = [];
  const whereClauses: string[] = [];

  if (normFilters.materialId !== undefined) {
    params.push(normFilters.materialId);
    whereClauses.push(`mvph.material_id = $${params.length}`);
  }

  if (normFilters.vehicleCategory !== undefined && normFilters.vehicleCategory !== "ALL") {
    params.push(normFilters.vehicleCategory);
    whereClauses.push(`mvph.vehicle_category = $${params.length}`);
  }

  if (normFilters.userId !== undefined && normFilters.userId.trim() !== "") {
    const searchVal = normFilters.userId.trim();
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        searchVal
      );
    if (isUuid) {
      params.push(searchVal);
      whereClauses.push(`mvph.changed_by_user_id = $${params.length}`);
    } else {
      params.push(`%${searchVal}%`);
      whereClauses.push(
        `(u.username ILIKE $${params.length} OR u.full_name ILIKE $${params.length})`
      );
    }
  }

  if (normFilters.dateFrom !== undefined && normFilters.dateFrom.trim() !== "") {
    params.push(normFilters.dateFrom.trim());
    whereClauses.push(`mvph.created_at >= ($${params.length}::date AT TIME ZONE 'Asia/Colombo')`);
  }

  if (normFilters.dateTo !== undefined && normFilters.dateTo.trim() !== "") {
    params.push(normFilters.dateTo.trim());
    whereClauses.push(`mvph.created_at < (($${params.length}::date + INTERVAL '1 day') AT TIME ZONE 'Asia/Colombo')`);
  }

  const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";
  const maxLimit = Math.min(Math.max(normFilters.limit ?? limit ?? 100, 1), 200);
  params.push(maxLimit);

  const res = await client.query<MaterialVehiclePriceHistoryRow>(
    `SELECT
       mvph.id,
       mvph.material_id,
       m.code AS material_code,
       m.name AS material_name,
       mvph.vehicle_category,
       mvph.pricing_unit,
       mvph.old_price_per_ft3::text AS old_price_per_ft3,
       mvph.new_price_per_ft3::text AS new_price_per_ft3,
       mvph.old_price_per_load::text AS old_price_per_load,
       mvph.new_price_per_load::text AS new_price_per_load,
       mvph.old_version,
       mvph.new_version,
       mvph.changed_by_user_id,
       u.username AS changed_by_username,
       u.full_name AS changed_by_name,
       u.role AS changed_by_role,
       mvph.reason,
       mvph.created_at
     FROM public.material_vehicle_price_history mvph
     JOIN public.materials m ON m.id = mvph.material_id
     JOIN public.users u ON u.id = mvph.changed_by_user_id
     ${whereSql}
     ORDER BY mvph.created_at DESC, mvph.id DESC
     LIMIT $${params.length}`,
    params
  );
  return res.rows;
}

export async function listMaterialAuditActivity(
  client: DbClient,
  filters?: MaterialActivityFilters,
  limit = 100
): Promise<MaterialActivityRow[]> {
  const normFilters: MaterialActivityFilters = filters ?? {};
  const params: unknown[] = [];
  const whereClauses: string[] = [
    `al.entity_type IN ('MATERIAL', 'MATERIAL_VEHICLE_PRICE')`,
  ];

  if (normFilters.materialId !== undefined) {
    params.push(String(normFilters.materialId));
    whereClauses.push(
      `split_part(COALESCE(al.entity_id, ''), '-', 1) = $${params.length}`
    );
  }

  if (normFilters.action !== undefined && normFilters.action.trim() !== "") {
    params.push(normFilters.action.trim().toUpperCase());
    whereClauses.push(`al.action = $${params.length}`);
  }

  if (normFilters.userId !== undefined && normFilters.userId.trim() !== "") {
    const searchVal = normFilters.userId.trim();
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        searchVal
      );
    if (isUuid) {
      params.push(searchVal);
      whereClauses.push(`al.user_id = $${params.length}`);
    } else {
      params.push(`%${searchVal}%`);
      whereClauses.push(
        `(u.username ILIKE $${params.length} OR u.full_name ILIKE $${params.length} OR COALESCE(al.details->>'actorUsername', '') ILIKE $${params.length})`
      );
    }
  }

  if (normFilters.dateFrom !== undefined && normFilters.dateFrom.trim() !== "") {
    params.push(normFilters.dateFrom.trim());
    whereClauses.push(
      `al.created_at >= ($${params.length}::date AT TIME ZONE 'Asia/Colombo')`
    );
  }

  if (normFilters.dateTo !== undefined && normFilters.dateTo.trim() !== "") {
    params.push(normFilters.dateTo.trim());
    whereClauses.push(
      `al.created_at < (($${params.length}::date + INTERVAL '1 day') AT TIME ZONE 'Asia/Colombo')`
    );
  }

  const maxLimit = Math.min(Math.max(normFilters.limit ?? limit ?? 100, 1), 200);
  params.push(maxLimit);

  const res = await client.query<MaterialActivityRow>(
    `SELECT
       al.id,
       al.user_id,
       u.username,
       u.full_name,
       u.role,
       al.action,
       al.entity_type,
       al.entity_id,
       al.details,
       al.ip_address::text AS ip_address,
       al.created_at
     FROM public.audit_logs al
     LEFT JOIN public.users u ON u.id = al.user_id
     WHERE ${whereClauses.join(" AND ")}
     ORDER BY al.created_at DESC, al.id DESC
     LIMIT $${params.length}`,
    params
  );
  return res.rows;
}
