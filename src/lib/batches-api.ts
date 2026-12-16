import { expireSession, getStoredSession } from "@/lib/auth";

export type BatchDataSyncEntry = {
  totalWaterVolume: number;
  influentPressurePT101: number;
  influentFlowRateFT101: number;
  influentPhAIT101: number;
  influentDissolvedCo2AT101: number;
  co2MassFlowFIT101: number;
  effluentFlowFT102: number;
  effluentFlowFT103: number;
  effluentDissolvedCo2AT102: number;
  effluentPhAIT103: number;
  injectedCo2: number;
  dissolvedCo2: number;
  energy: number;
  co2Weight: number;
  systemRuntime: string;
  timestamp: string;
  systemStatus: boolean;
};

export type BatchSyncItem = {
  id?: string;
  batchCode: string;
  co2Injected: string;
  startTime: string;
  endTime: string;
  cement?: number;
  coarse?: number;
  fines?: number;
  addMixture?: number;
  admixture?: number;
  batchData: BatchDataSyncEntry[];
};

export type BatchPrinterData = {
  date: string | null;
  batchNumber: string | null;
  truckNumber: string | null;
  time: string | null;
  timestamp: string | null;
  cycleNumber: number;
  cycleSeconds: number;
  sand: number | null;
  aggregate10mm: number | null;
  aggregate20mm: number | null;
  cement1: number | null;
  cement2: number | null;
  water: number | null;
  admixture: number | null;
  total: number | null;
  carbonated: boolean;
};

type BackendBatchDataSyncDto = Partial<BatchDataSyncEntry> & {
  Co2weight?: string | number | null;
  co2weight?: string | number | null;
  co2Weight?: string | number | null;
};
type BackendBatchSyncDto = {
  id?: string | number | null;
  batchCode?: string | null;
  co2Injected?: string | number | null;
  startTime?: string | null;
  endTime?: string | null;
  cement?: string | number | null;
  coarse?: string | number | null;
  Coarse?: string | number | null;
  fines?: string | number | null;
  addMixture?: string | number | null;
  admixture?: string | number | null;
  batchData?: BackendBatchDataSyncDto[] | null;
};

type BackendBatchPrinterDataDto = {
  date?: string | null;
  batchNumber?: string | null;
  truckNumber?: string | null;
  time?: string | null;
  timestamp?: string | null;
  cycleNumber?: string | number | null;
  cycleSeconds?: string | number | null;
  sand?: string | number | null;
  aggregate10mm?: string | number | null;
  aggregate20mm?: string | number | null;
  cement1?: string | number | null;
  cement2?: string | number | null;
  water?: string | number | null;
  admixture?: string | number | null;
  total?: string | number | null;
  carbonated?: boolean | null;
};

const batchDetailCache = new Map<string, BatchSyncItem>();
const batchDetailRequests = new Map<string, Promise<BatchSyncItem>>();
const printerDataCache = new Map<string, BatchPrinterData[]>();
const printerDataRequests = new Map<string, Promise<BatchPrinterData[]>>();

function getBatchesEndpoint(projectId?: string) {
  const base = import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, "") ?? "";
  const endpoint = base ? `${base}/api/batches` : "/api/batches";
  return projectId ? `${endpoint}?projectId=${encodeURIComponent(projectId)}` : endpoint;
}

function getBatchPrinterDataEndpoint() {
  const base = import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, "") ?? "";
  return base ? `${base}/api/batch-printer-data` : "/api/batch-printer-data";
}

function toNumber(value: unknown) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function toNullableNumber(value: string | number | null | undefined) {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function toOptionalNumber(value: string | number | null | undefined) {
  if (value == null || value === "") return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function mapBatchPrinterData(dto: BackendBatchPrinterDataDto): BatchPrinterData {
  return {
    date: dto.date ?? null,
    batchNumber: dto.batchNumber ?? null,
    truckNumber: dto.truckNumber ?? null,
    time: dto.time ?? null,
    timestamp: dto.timestamp ?? null,
    cycleNumber: toNumber(dto.cycleNumber),
    cycleSeconds: toNumber(dto.cycleSeconds),
    sand: toNullableNumber(dto.sand),
    aggregate10mm: toNullableNumber(dto.aggregate10mm),
    aggregate20mm: toNullableNumber(dto.aggregate20mm),
    cement1: toNullableNumber(dto.cement1),
    cement2: toNullableNumber(dto.cement2),
    water: toNullableNumber(dto.water),
    admixture: toNullableNumber(dto.admixture),
    total: toNullableNumber(dto.total),
    carbonated: Boolean(dto.carbonated),
  };
}

function mapBatchData(dto: BackendBatchDataSyncDto): BatchDataSyncEntry {
  const co2WeightValue = dto.co2Weight ?? dto.co2weight ?? dto.Co2weight ?? 0;

  return {
    totalWaterVolume: toNumber(dto.totalWaterVolume),
    influentPressurePT101: toNumber(dto.influentPressurePT101),
    influentFlowRateFT101: toNumber(dto.influentFlowRateFT101),
    influentPhAIT101: toNumber(dto.influentPhAIT101),
    influentDissolvedCo2AT101: toNumber(dto.influentDissolvedCo2AT101),
    co2MassFlowFIT101: toNumber(dto.co2MassFlowFIT101),
    effluentFlowFT102: toNumber(dto.effluentFlowFT102),
    effluentFlowFT103: toNumber(dto.effluentFlowFT103),
    effluentDissolvedCo2AT102: toNumber(dto.effluentDissolvedCo2AT102),
    effluentPhAIT103: toNumber(dto.effluentPhAIT103),
    injectedCo2: toNumber(dto.injectedCo2),
    dissolvedCo2: toNumber(dto.dissolvedCo2),
    energy: toNumber(dto.energy),
    co2Weight: toNumber(co2WeightValue),
    systemRuntime: String(dto.systemRuntime ?? "").trim(),
    timestamp: String(dto.timestamp ?? "").trim(),
    systemStatus: Boolean(dto.systemStatus),
  };
}

function mapBatch(dto: BackendBatchSyncDto): BatchSyncItem {
  return {
    id: dto.id == null ? undefined : String(dto.id),
    batchCode: (dto.batchCode ?? "").trim(),
    co2Injected: String(dto.co2Injected ?? "").trim(),
    startTime: (dto.startTime ?? "").trim(),
    endTime: (dto.endTime ?? "").trim(),
    cement: toOptionalNumber(dto.cement),
    coarse: toOptionalNumber(dto.coarse ?? dto.Coarse),
    fines: toOptionalNumber(dto.fines),
    addMixture: toOptionalNumber(dto.addMixture),
    admixture: toOptionalNumber(dto.admixture),
    batchData: (dto.batchData ?? []).map(mapBatchData),
  };
}

export async function fetchBatchesApi(token?: string | null, projectId?: string) {
  const authToken = token ?? getStoredSession().token;
  const response = await fetch(getBatchesEndpoint(projectId), {
    headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
  });

  if (!response.ok) {
    if (response.status === 401) {
      expireSession();
      throw new Error("Your session has expired. Please sign in again.");
    }
    throw new Error(`Unable to load batches (${response.status})`);
  }

  const data = (await response.json()) as BackendBatchSyncDto[];
  return data.map(mapBatch).filter((batch) => batch.batchCode);
}

export function fetchBatchDetailsApi(batchId: string, token?: string | null) {
  const authToken = token ?? getStoredSession().token;
  const cacheKey = `${authToken ?? ""}:${batchId}`;
  const cached = batchDetailCache.get(cacheKey);
  if (cached) return Promise.resolve(cached);

  const existingRequest = batchDetailRequests.get(cacheKey);
  if (existingRequest) return existingRequest;

  const base = import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, "") ?? "";
  const endpoint = base ? `${base}/api/batches/${encodeURIComponent(batchId)}` : `/api/batches/${encodeURIComponent(batchId)}`;
  const request = fetch(endpoint, {
    headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
  }).then(async (response) => {
    if (!response.ok) {
      if (response.status === 401) {
        expireSession();
        throw new Error("Your session has expired. Please sign in again.");
      }
      throw new Error(`Unable to load batch details (${response.status})`);
    }

    const data = (await response.json()) as BackendBatchSyncDto;
    const batch = mapBatch(data);
    batchDetailCache.set(cacheKey, batch);
    return batch;
  }).finally(() => {
    batchDetailRequests.delete(cacheKey);
  });
  batchDetailRequests.set(cacheKey, request);
  return request;
}

export function fetchBatchPrinterDataApi(token?: string | null) {
  const authToken = token ?? getStoredSession().token;
  const cacheKey = authToken ?? "";
  const cached = printerDataCache.get(cacheKey);
  if (cached) return Promise.resolve(cached);

  const existingRequest = printerDataRequests.get(cacheKey);
  if (existingRequest) return existingRequest;

  const request = fetch(getBatchPrinterDataEndpoint(), {
    headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
  }).then(async (response) => {
    if (!response.ok) {
      if (response.status === 401) {
        expireSession();
        throw new Error("Your session has expired. Please sign in again.");
      }
      throw new Error(`Unable to load batch printer data (${response.status})`);
    }

    const data = (await response.json()) as BackendBatchPrinterDataDto[];
    const batches = data.map(mapBatchPrinterData);
    printerDataCache.set(cacheKey, batches);
    return batches;
  }).finally(() => {
    printerDataRequests.delete(cacheKey);
  });
  printerDataRequests.set(cacheKey, request);
  return request;
}
