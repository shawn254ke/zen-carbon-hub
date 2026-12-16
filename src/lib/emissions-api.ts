import { expireSession, getStoredSession } from "@/lib/auth";

export type TransportMethod = "fuel" | "distance";
export type EnergySource = "kenya_grid" | "flamingo_generator";
export type EmissionRecordStatus = "COMPLETE" | "PENDING";
export type CdrInclusionStatus =
  "INCLUDED" | "EXCLUDED_BY_BOUNDARY" | "EXCLUDED_AFTER_MATERIALITY" | "PENDING_DECISION";

export type CreateEmissionActivityRequest = {
  projectId: string;
  category: "transport" | "energy";
  activity: string;
  period: string;
  transportMethod?: TransportMethod;
  shipmentReference?: string;
  batchReference?: string;
  route?: string;
  fuelUsedLitres?: number;
  dieselDirectEmissionFactor?: number;
  dieselWttEmissionFactor?: number;
  shipmentLoadKg?: number;
  distanceKm?: number;
  freightDirectEmissionFactor?: number;
  freightWttEmissionFactor?: number;
  vehicleClass?: string;
  vehicleModelYear?: number;
  fuelType?: string;
  payloadCapacityKg?: number;
  capacityUtilizationPercent?: number;
  materialMassReceivedKg?: number;
  batchMaterialMassConsumedKg?: number;
  factorSource?: string;
  factorEvidence?: string;
  ukToKenyaProxyUsed?: boolean;
  cdrInclusionStatus?: CdrInclusionStatus;
  energySource?: EnergySource;
  site?: string;
  batchWindow?: string;
  meterStartKwh?: number;
  meterEndKwh?: number;
  gridEmissionFactorKgPerKwh?: number;
  generatorDieselUsedLitres?: number;
  generatorElectricityProducedKwh?: number;
};

export type EmissionActivityRecord = {
  id: number;
  projectId: string;
  category: "transport" | "energy";
  scope: "scope1" | "scope2" | "scope3";
  activity: string;
  period: string;
  emissionsKgCo2e: number | null;
  fullShipmentEmissionsKgCo2e: number | null;
  allocatedBatchEmissionsKgCo2e: number | null;
  unallocatedEmissionsKgCo2e: number | null;
  activityQuantityKwh: number | null;
  status: EmissionRecordStatus;
  details: Record<string, unknown>;
  createdAt: string;
};

export type EnergyEmissionFactorSettings = {
  kgCo2ePerKwh: number | null;
};

function emissionPeriodSortValue(period: string) {
  const date = /^(\d{4})-(\d{2})-(\d{2})$/.exec(period);
  if (date) {
    return Date.UTC(Number(date[1]), Number(date[2]) - 1, Number(date[3]));
  }

  const month = /^(\d{4})-(\d{2})$/.exec(period);
  if (month) {
    return Date.UTC(Number(month[1]), Number(month[2]), 0);
  }

  const quarter = /^(\d{4})-Q([1-4])$/i.exec(period);
  if (quarter) {
    return Date.UTC(Number(quarter[1]), Number(quarter[2]) * 3, 0);
  }

  const parsed = Date.parse(period);
  return Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed;
}

export function compareEmissionPeriodsNewestFirst(
  left: { period: string },
  right: { period: string },
) {
  return emissionPeriodSortValue(right.period) - emissionPeriodSortValue(left.period);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseActivity(value: unknown): EmissionActivityRecord {
  if (!isRecord(value)) throw new Error("The emissions service returned an unexpected response.");
  const numericFields = ["id"] as const;
  if (
    !numericFields.every((field) => typeof value[field] === "number") ||
    typeof value.projectId !== "string" ||
    (value.category !== "transport" && value.category !== "energy") ||
    (value.scope !== "scope1" && value.scope !== "scope2" && value.scope !== "scope3") ||
    typeof value.activity !== "string" ||
    typeof value.period !== "string" ||
    (value.status !== "COMPLETE" && value.status !== "PENDING")
  ) {
    throw new Error("The emissions service returned an activity in an unexpected format.");
  }

  const nullableNumber = (field: string) => {
    const item = value[field];
    if (item === null || item === undefined) return null;
    if (typeof item !== "number" || !Number.isFinite(item)) {
      throw new Error(`The emissions service returned an invalid ${field} value.`);
    }
    return item;
  };

  return {
    id: value.id as number,
    projectId: value.projectId,
    category: value.category,
    scope: value.scope,
    activity: value.activity,
    period: value.period,
    emissionsKgCo2e: nullableNumber("emissionsKgCo2e"),
    fullShipmentEmissionsKgCo2e: nullableNumber("fullShipmentEmissionsKgCo2e"),
    allocatedBatchEmissionsKgCo2e: nullableNumber("allocatedBatchEmissionsKgCo2e"),
    unallocatedEmissionsKgCo2e: nullableNumber("unallocatedEmissionsKgCo2e"),
    activityQuantityKwh: nullableNumber("activityQuantityKwh"),
    status: value.status,
    details: isRecord(value.details) ? value.details : {},
    createdAt: typeof value.createdAt === "string" ? value.createdAt : "",
  };
}

function getEmissionsEndpoint() {
  const base = import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, "") ?? "";
  return `${base}/api/emissions`;
}

function getEnergyFactorEndpoint() {
  return `${getEmissionsEndpoint()}/energy-factor`;
}

function getHeaders(includeJson = false) {
  const token = getStoredSession().token;
  return {
    ...(includeJson ? { "Content-Type": "application/json" } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

function throwForHttpError(response: Response) {
  if (response.status === 401) {
    expireSession();
    throw new Error("Your session has expired. Please sign in again.");
  }
  if (!response.ok) {
    throw new Error(`Unable to save emissions data (HTTP ${response.status}).`);
  }
}

function parseEnergyEmissionFactor(value: unknown): EnergyEmissionFactorSettings {
  if (!isRecord(value)) {
    throw new Error("The emissions service returned energy settings in an unexpected format.");
  }
  const factor = value.kgCo2ePerKwh;
  if (factor !== null && (typeof factor !== "number" || !Number.isFinite(factor) || factor < 0)) {
    throw new Error("The emissions service returned an invalid energy emission factor.");
  }
  return { kgCo2ePerKwh: factor };
}

export async function fetchEnergyEmissionFactor(signal?: AbortSignal) {
  const response = await fetch(getEnergyFactorEndpoint(), {
    headers: getHeaders(),
    signal,
  });
  throwForHttpError(response);
  return parseEnergyEmissionFactor(await response.json());
}

export async function saveEnergyEmissionFactor(kgCo2ePerKwh: number) {
  const response = await fetch(getEnergyFactorEndpoint(), {
    method: "PUT",
    headers: getHeaders(true),
    body: JSON.stringify({ kgCo2ePerKwh }),
  });
  throwForHttpError(response);
  return parseEnergyEmissionFactor(await response.json());
}

export async function fetchEmissionActivities(signal?: AbortSignal, projectId?: string) {
  const endpoint = projectId
    ? `${getEmissionsEndpoint()}?projectId=${encodeURIComponent(projectId)}`
    : getEmissionsEndpoint();
  const response = await fetch(endpoint, {
    headers: getHeaders(),
    signal,
  });
  throwForHttpError(response);
  const payload: unknown = await response.json();
  if (!Array.isArray(payload)) {
    throw new Error("The emissions service returned an unexpected list.");
  }
  return payload.map(parseActivity);
}

export async function createEmissionActivity(payload: CreateEmissionActivityRequest) {
  const response = await fetch(getEmissionsEndpoint(), {
    method: "POST",
    headers: getHeaders(true),
    body: JSON.stringify(payload),
  });
  throwForHttpError(response);
  return parseActivity(await response.json());
}

export async function deleteEmissionActivity(id: number) {
  const response = await fetch(`${getEmissionsEndpoint()}/${id}`, {
    method: "DELETE",
    headers: getHeaders(),
  });
  if (response.status === 401) {
    expireSession();
    throw new Error("Your session has expired. Please sign in again.");
  }
  if (!response.ok) {
    throw new Error(`Unable to delete emission activity (HTTP ${response.status}).`);
  }
}
