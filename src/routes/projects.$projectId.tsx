import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { AppShell } from "@/components/app-shell";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ArrowLeft, Plus, Download, FlaskConical, Loader2, Search, ChevronLeft } from "lucide-react";
import { getStoredSession, useAuth } from "@/lib/auth";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogTrigger } from "@/components/ui/dialog";
import { ChevronDown, ChevronRight, Settings2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { toast } from "sonner";
import { getDefaultDepartments } from "@/lib/evidence-config-api";
import { fetchProjectsApi, getProjectsCache, type Batch, type EvidenceItem, type LabResult, type LaboratoryAnalysis, type Project } from "@/lib/projects-api";
import {
  compareEmissionPeriodsNewestFirst,
  fetchEmissionActivities,
  type EmissionActivityRecord,
} from "@/lib/emissions-api";
import {
  fetchBatchDetailsApi,
  fetchBatchPrinterDataApi,
  type BatchDataSyncEntry,
  type BatchPrinterData,
  type BatchSyncItem,
} from "@/lib/batches-api";
import { useProjects } from "@/lib/projects-context";

const DEPARTMENTS = getDefaultDepartments();
const BATCH_PAGE_SIZE = 10;

type ExtraBatch = {
  id: string;
  projectId: string;
  code: string;
  runDate: string;
  timestamp?: string;
  finesKg: number;
  coarseKg: number;
  biocharKg?: number;
  cementKg: number;
  waterKg: number;
  admixtureKg?: number;
  createdBy: string;
  status: "complete" | "in_progress" | "failed";
};

const EXTRA_BATCH_KEY = "zc_extra_batches_v1";

type Pathway = "liquid_co2" | "carbonated_water";
const PROJECT_SETTINGS_KEY = "zc_project_settings_v1";

function isPlaceholderBatchCode(value: string | null | undefined) {
  const code = String(value ?? "").trim();
  if (!code) return true;

  const normalized = code.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!normalized) return true;

  if (normalized === "b1" || normalized === "batch1") return true;
  return false;
}

function getExtraBatchTimestamp(batch: ExtraBatch) {
  if (batch.timestamp) return batch.timestamp;
  const createdAt = /^bx_(\d+)$/.exec(batch.id)?.[1];
  if (!createdAt) return undefined;
  const date = new Date(Number(createdAt));
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function toCsvValue(value: string | number | boolean | null | undefined) {
  const asString = String(value ?? "");
  const escaped = asString.replace(/"/g, '""');
  return `"${escaped}"`;
}

function downloadCsv(filename: string, rows: Array<Record<string, string | number | boolean | null | undefined>>) {
  if (rows.length === 0) {
    rows = [{ "": "" }];
  }

  const headers = Object.keys(rows[0]);
  const csvContent = [
    headers.join(","),
    ...rows.map((row) => headers.map((header) => toCsvValue(row[header])).join(",")),
  ].join("\n");

  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function sanitizeFileName(value: string) {
  return value.replace(/[^a-z0-9._-]+/gi, "_").replace(/_+/g, "_").replace(/^_|_$/g, "") || "batch";
}

function normalizePathway(rawPathway: string | null | undefined): Pathway | undefined {
  const normalized = (rawPathway ?? "").trim().toLowerCase();
  if (normalized === "liquid_co2" || normalized === "carbonated_water") {
    return normalized;
  }
  return undefined;
}

function getStoredProjectPathway(projectId: string): Pathway | undefined {
  if (typeof window === "undefined") return undefined;

  const raw = window.localStorage.getItem(PROJECT_SETTINGS_KEY);
  if (!raw) return undefined;

  try {
    const map = JSON.parse(raw) as Record<string, { pathway?: string }>;
    return normalizePathway(map[projectId]?.pathway);
  } catch {
    return undefined;
  }
}

function setStoredProjectPathway(projectId: string, pathway: Pathway) {
  if (typeof window === "undefined") return;

  const raw = window.localStorage.getItem(PROJECT_SETTINGS_KEY);
  let map: Record<string, { pathway?: Pathway }> = {};
  if (raw) {
    try {
      map = JSON.parse(raw);
    } catch {
      map = {};
    }
  }

  map[projectId] = { ...map[projectId], pathway };
  window.localStorage.setItem(PROJECT_SETTINGS_KEY, JSON.stringify(map));
}

type LiquidCo2Entry = { id: string; co2InjectedG: number; timestamp: string };
type CarbonatedWaterEntry = {
  id: string;
  waterUsed: number;
  initialPh: number;
  finalPh: number;
  initialDissolvedCo2: number;
  finalDissolvedCo2: number;
  initialTemp: number;
  finalTemp: number;
  initialPressure: number;
  finalPressure: number;
  initialFlowRate: number;
  finalFlowRate: number;
  energyUsed: number;
  timestamp: string;
};
type BatchDataEntry = LiquidCo2Entry | CarbonatedWaterEntry;
const BATCH_DATA_KEY = "zc_batch_data_v1";

function getBatchReadingAnomaly(field: string, value: number) {
  if (!Number.isFinite(value)) return undefined;
  if (value < 0) return "Negative values are not allowed";

  if (field === "initialPh" || field === "influentPhAIT101") {
    return value < 7 || value > 8.5 ? "Outside expected range of 7 to 8.5" : undefined;
  }
  if (field === "finalPh" || field === "effluentPhAIT103") {
    return value < 4 || value > 7 ? "Outside expected range of 4 to 7" : undefined;
  }
  if (field === "initialTemp" || field === "finalTemp") {
    return value < 20 || value > 30 ? "Outside expected range of 20 to 30 °C" : undefined;
  }
  if (field === "initialPressure" || field === "finalPressure" || field === "influentPressurePT101") {
    return value > 5 ? "Exceeds maximum pressure of 5 bars" : undefined;
  }

  return undefined;
}

function BatchReadingValue({ field, value }: { field: string; value: number }) {
  const anomaly = getBatchReadingAnomaly(field, value);
  return (
    <span className={anomaly ? "font-semibold text-destructive" : undefined} title={anomaly}>
      {value}
    </span>
  );
}

function mapApiBatchToEntries(batch: Batch, pathway: Pathway): BatchDataEntry[] {
  const hasTimestamp = Boolean(batch.timestamp || batch.runDate);

  if (pathway === "liquid_co2") {
    if (batch.co2Injected == null && !hasTimestamp) return [];
    return [{
      id: `api-${batch.id}`,
      co2InjectedG: Number(batch.co2Injected ?? 0),
      timestamp: batch.timestamp ?? batch.runDate,
    }];
  }

  const hasCarbonatedWaterData =
    batch.waterUsed != null ||
    batch.initialPh != null ||
    batch.finalPh != null ||
    batch.dissolvedCo2 != null ||
    batch.initialTemp != null ||
    batch.finalTemp != null ||
    batch.initialPressure != null ||
    batch.finalPressure != null ||
    batch.initialFlowRate != null ||
    batch.finalFlowRate != null ||
    batch.energy != null ||
    hasTimestamp;

  if (!hasCarbonatedWaterData) return [];

  return [{
    id: `api-${batch.id}`,
    waterUsed: Number(batch.waterUsed ?? 0),
    initialPh: Number(batch.initialPh ?? 0),
    finalPh: Number(batch.finalPh ?? 0),
    initialDissolvedCo2: Number(batch.dissolvedCo2 ?? 0),
    finalDissolvedCo2: Number(batch.dissolvedCo2 ?? 0),
    initialTemp: Number(batch.initialTemp ?? 0),
    finalTemp: Number(batch.finalTemp ?? 0),
    initialPressure: Number(batch.initialPressure ?? 0),
    finalPressure: Number(batch.finalPressure ?? 0),
    initialFlowRate: Number(batch.initialFlowRate ?? 0),
    finalFlowRate: Number(batch.finalFlowRate ?? 0),
    energyUsed: Number(batch.energy?.replace(/[^0-9.-]/g, "") ?? 0),
    timestamp: batch.timestamp ?? batch.runDate,
  }];
}

type Analysis = {
  fileName: string;
  summary: string;
  keyFindings?: string;
  recommendation?: string;
  author: string;
  uploadedOn: string;
};

const ANALYSIS_KEY = "zc_lab_analyses_v1";

export const Route = createFileRoute("/projects/$projectId")({
  component: ProjectDetail,
  notFoundComponent: () => (
    <AppShell title="Project not found">
      <p className="text-muted-foreground">This project doesn't exist.</p>
    </AppShell>
  ),
  errorComponent: () => (
    <AppShell title="Error">
      <p className="text-muted-foreground">Something went wrong loading this project.</p>
    </AppShell>
  ),
  loader: async ({ params }) => {
    const cachedProject = getProjectsCache().find((project) => project.id === params.projectId);
    if (cachedProject) {
      return cachedProject;
    }

    const projects = await fetchProjectsApi().catch(() => getProjectsCache());
    const p = projects.find((project) => project.id === params.projectId);
    if (!p) throw notFound();
    return p;
  },
});


function useAnalyses() {
  const [analyses, setAnalyses] = useState<Record<string, Analysis>>({});
  useEffect(() => {
    const raw = typeof window !== "undefined" ? window.localStorage.getItem(ANALYSIS_KEY) : null;
    if (raw) {
      try { setAnalyses(JSON.parse(raw)); } catch { /* ignore */ }
    }
  }, []);
  return { analyses };
}

function mapProjectAnalyses(project: Project): Record<string, Analysis> {
  return Object.fromEntries(
    ((project.labAnalysis ?? []) as LaboratoryAnalysis[])
      .filter((analysis) => analysis.labResultId)
      .map((analysis) => [
        analysis.labResultId as string,
        {
          fileName: analysis.fileName,
          summary: analysis.summary ?? "",
          keyFindings: analysis.findings,
          recommendation: analysis.recommendations,
          author: analysis.uploadedBy ?? "System",
          uploadedOn: "—",
        },
      ]),
  );
}

function ProjectDetail() {
  const loaderProject = Route.useLoaderData();
  const { projects, isLoading: areProjectsLoading } = useProjects();
  const refreshedProject = projects.find((item) => item.id === loaderProject.id);
  const project = !areProjectsLoading && refreshedProject ? refreshedProject : loaderProject;
  const { can, user, token } = useAuth();
  const [downloadingEvidenceIds, setDownloadingEvidenceIds] = useState<Record<string, boolean>>({});
  const [downloadingEvidenceDeptKeys, setDownloadingEvidenceDeptKeys] = useState<Record<string, boolean>>({});
  const { analyses: storedAnalyses } = useAnalyses();
  const analyses = useMemo(
    () => ({
      ...mapProjectAnalyses(project),
      ...storedAnalyses,
    }),
    [project, storedAnalyses],
  );
  const [extraBatches, setExtraBatches] = useState<ExtraBatch[]>([]);
  useEffect(() => {
    const raw = typeof window !== "undefined" ? window.localStorage.getItem(EXTRA_BATCH_KEY) : null;
    if (raw) { try { setExtraBatches(JSON.parse(raw)); } catch { /* ignore */ } }
  }, []);
  const persistExtra = (next: ExtraBatch[]) => {
    setExtraBatches(next);
    window.localStorage.setItem(EXTRA_BATCH_KEY, JSON.stringify(next));
  };

  // Per-project pathway setting: prefer API/cache value, then local storage fallback.
  const [pathway, setPathway] = useState<Pathway>(normalizePathway(project.pathway) ?? "liquid_co2");
  useEffect(() => {
    const pathwayFromProject = normalizePathway(project.pathway);
    const pathwayFromStorage = getStoredProjectPathway(project.id);
    const nextPathway = pathwayFromProject ?? pathwayFromStorage ?? "liquid_co2";

    setPathway(nextPathway);

    // Keep local storage aligned with the server-backed project value.
    if (pathwayFromProject && pathwayFromProject !== pathwayFromStorage) {
      setStoredProjectPathway(project.id, pathwayFromProject);
    }
  }, [project.id, project.pathway]);

  const persistPathway = (p: Pathway) => {
    setPathway(p);
    setStoredProjectPathway(project.id, p);
  };
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Batch data entries keyed by batchId
  const [batchData, setBatchData] = useState<Record<string, BatchDataEntry[]>>({});
  useEffect(() => {
    const raw = typeof window !== "undefined" ? window.localStorage.getItem(BATCH_DATA_KEY) : null;
    if (raw) { try { setBatchData(JSON.parse(raw)); } catch { /* ignore */ } }
  }, []);
  const persistBatchData = (next: Record<string, BatchDataEntry[]>) => {
    setBatchData(next);
    window.localStorage.setItem(BATCH_DATA_KEY, JSON.stringify(next));
  };
  const addBatchEntry = (batchId: string, entry: BatchDataEntry) => {
    const next = { ...batchData, [batchId]: [...(batchData[batchId] ?? []), entry] };
    persistBatchData(next);
  };

  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [entryDialogBatch, setEntryDialogBatch] = useState<string | null>(null);
  const [syncedBatchDetails, setSyncedBatchDetails] = useState<Record<string, BatchSyncItem>>({});
  const [batchDetailLoading, setBatchDetailLoading] = useState<Record<string, boolean>>({});
  const [batchDetailErrors, setBatchDetailErrors] = useState<Record<string, string>>({});
  const [batchPrinterData, setBatchPrinterData] = useState<BatchPrinterData[]>([]);
  const [isLoadingPrinterData, setIsLoadingPrinterData] = useState(false);
  const [printerDataError, setPrinterDataError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState("operations");
  const [batchEmissionActivities, setBatchEmissionActivities] = useState<EmissionActivityRecord[]>([]);
  const [isLoadingEmissions, setIsLoadingEmissions] = useState(false);
  const [emissionsError, setEmissionsError] = useState<string | null>(null);

  const loadSyncedBatch = useCallback(async (batchId: string) => {
    setBatchDetailLoading((current) => ({ ...current, [batchId]: true }));
    try {
      const batch = await fetchBatchDetailsApi(batchId, token);
      setSyncedBatchDetails((current) => ({ ...current, [batchId]: batch }));
      setBatchDetailErrors((current) => {
        const next = { ...current };
        delete next[batchId];
        return next;
      });
    } catch (error) {
      setBatchDetailErrors((current) => ({
        ...current,
        [batchId]: error instanceof Error ? error.message : "Unable to load batch details.",
      }));
    } finally {
      setBatchDetailLoading((current) => ({ ...current, [batchId]: false }));
    }
  }, [token]);

  useEffect(() => {
    if (activeTab !== "concrete-batches") return;
    let cancelled = false;

    setIsLoadingPrinterData(true);
    void fetchBatchPrinterDataApi(token)
      .then((data) => {
        if (!cancelled) {
          setBatchPrinterData(data);
          setPrinterDataError(null);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setBatchPrinterData([]);
          setPrinterDataError(error instanceof Error ? error.message : "Unable to load concrete batch data.");
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingPrinterData(false);
      });

    return () => { cancelled = true; };
  }, [activeTab, token]);

  useEffect(() => {
    if (activeTab !== "emissions") return;
    const controller = new AbortController();

    setBatchEmissionActivities([]);
    setIsLoadingEmissions(true);
    setEmissionsError(null);
    void fetchEmissionActivities(controller.signal)
      .then((activities) => {
        if (!controller.signal.aborted) setBatchEmissionActivities(activities);
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setEmissionsError(
            error instanceof Error ? error.message : "Unable to load project emissions.",
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoadingEmissions(false);
      });

    return () => controller.abort();
  }, [activeTab, project.id]);

  const apiBatches = (project.batch ?? []).filter((b) => {
    const code = (b.code ?? "").trim();
    return code.length > 0 && !isPlaceholderBatchCode(code);
  });
  const projectExtras = extraBatches.filter((b) => {
    const code = (b.code ?? "").trim();
    return b.projectId === project.id && code.length > 0 && !isPlaceholderBatchCode(code);
  });
  const normalizeBatchCode = (value: string | undefined | null) => (value ?? "").trim().toLowerCase();
  const allBatches = useMemo(() => {
    const seen = new Set<string>();
    const merged: Array<{
      id: string;
      code: string;
      runDate: string;
      timestamp?: string;
      finesKg?: number;
      coarseKg?: number;
      biocharKg?: number;
      cementKg?: number;
      waterKg?: number;
      admixtureKg?: number;
      status: "complete" | "in_progress" | "failed";
      createdBy: string;
      extra?: ExtraBatch;
      apiBatch?: Batch;
    }> = [];

    const pushDistinct = (batch: { id: string; code: string; runDate: string; timestamp?: string; finesKg?: number; coarseKg?: number; biocharKg?: number; cementKg?: number; waterKg?: number; admixtureKg?: number; status: "complete" | "in_progress" | "failed"; createdBy: string; extra?: ExtraBatch; apiBatch?: Batch; }) => {
      const key = normalizeBatchCode(batch.code);
      if (!key || seen.has(key)) return;
      seen.add(key);
      merged.push(batch);
    };

    projectExtras.forEach((b) => {
      pushDistinct({
        id: b.id, code: b.code, runDate: b.runDate, timestamp: getExtraBatchTimestamp(b),
        finesKg: b.finesKg, coarseKg: b.coarseKg, biocharKg: b.biocharKg,
        cementKg: b.cementKg, waterKg: b.waterKg, admixtureKg: b.admixtureKg,
        status: b.status, createdBy: b.createdBy, extra: b, apiBatch: undefined,
      });
    });

    apiBatches.forEach((b) => {
      pushDistinct({
        id: b.id, code: b.code, runDate: b.runDate,
        timestamp: b.timestamp,
        finesKg: b.fines,
        coarseKg: b.coarse,
        biocharKg: undefined,
        cementKg: b.cement,
        waterKg: b.waterUsed,
        admixtureKg: b.addMixture,
        status: b.status, createdBy: "—", extra: undefined, apiBatch: b,
      });
    });

    return merged.sort((left, right) => {
      const leftTimestamp = Date.parse(left.timestamp ?? "");
      const rightTimestamp = Date.parse(right.timestamp ?? "");
      if (!Number.isFinite(leftTimestamp)) return Number.isFinite(rightTimestamp) ? 1 : 0;
      if (!Number.isFinite(rightTimestamp)) return -1;
      return rightTimestamp - leftTimestamp;
    });
  }, [apiBatches, projectExtras]);
  const [batchSearch, setBatchSearch] = useState("");
  const [batchSortOrder, setBatchSortOrder] = useState("newest");
  const [batchPage, setBatchPage] = useState(1);
  const filteredBatches = useMemo(() => {
    const query = batchSearch.trim().toLowerCase();
    return allBatches
      .filter((batch) => !query || batch.code.toLowerCase().includes(query))
      .sort((left, right) => {
        const leftTimestamp = Date.parse(left.timestamp ?? "");
        const rightTimestamp = Date.parse(right.timestamp ?? "");
        if (!Number.isFinite(leftTimestamp)) return Number.isFinite(rightTimestamp) ? 1 : 0;
        if (!Number.isFinite(rightTimestamp)) return -1;
        return batchSortOrder === "newest" ? rightTimestamp - leftTimestamp : leftTimestamp - rightTimestamp;
      });
  }, [allBatches, batchSearch, batchSortOrder]);
  const batchPageCount = Math.max(1, Math.ceil(filteredBatches.length / BATCH_PAGE_SIZE));
  const currentBatchPage = Math.min(batchPage, batchPageCount);
  const visibleBatches = filteredBatches.slice(
    (currentBatchPage - 1) * BATCH_PAGE_SIZE,
    currentBatchPage * BATCH_PAGE_SIZE,
  );
  const latestOperationBatch = allBatches[0];
  const latestOperationBatchId = latestOperationBatch?.apiBatch?.backendId;
  useEffect(() => {
    if (latestOperationBatchId && !syncedBatchDetails[latestOperationBatchId]) {
      void loadSyncedBatch(latestOperationBatchId);
    }
  }, [latestOperationBatchId, loadSyncedBatch, syncedBatchDetails]);

  const latestOperationSyncedBatch = latestOperationBatch
    ? syncedBatchDetails[latestOperationBatchId ?? ""]
    : undefined;
  const latestOperationReading = latestOperationSyncedBatch?.batchData.reduce<BatchDataSyncEntry | undefined>(
    (latest, entry) => {
      if (!latest) return entry;
      const entryTimestamp = Date.parse(entry.timestamp);
      const latestTimestamp = Date.parse(latest.timestamp);
      if (!Number.isFinite(entryTimestamp)) return Number.isFinite(latestTimestamp) ? latest : entry;
      if (!Number.isFinite(latestTimestamp) || entryTimestamp > latestTimestamp) return entry;
      return latest;
    },
    undefined,
  );
  const formatOperationValue = (value: number | undefined, unit: string) =>
    Number.isFinite(value)
      ? `${Number(value).toLocaleString(undefined, { maximumFractionDigits: 2 })}${unit ? ` ${unit}` : ""}`
      : "—";
  const averagePh = latestOperationReading
    ? (latestOperationReading.influentPhAIT101 + latestOperationReading.effluentPhAIT103) / 2
    : latestOperationBatch?.apiBatch?.initialPh != null && latestOperationBatch.apiBatch.finalPh != null
      ? (latestOperationBatch.apiBatch.initialPh + latestOperationBatch.apiBatch.finalPh) / 2
      : undefined;
  const [addOpen, setAddOpen] = useState(false);
  const labs = project.labResults ?? [];
  const evidence = project.evidences ?? [];
  const emissions = useMemo(() => {
    return batchEmissionActivities
      .filter((activity) => activity.projectId === project.id)
      .sort(compareEmissionPeriodsNewestFirst);
  }, [batchEmissionActivities, project.id]);
  const totalProjectEmissionsKgCo2e = useMemo(
    () => emissions.reduce((total, activity) => total + (activity.emissionsKgCo2e ?? 0), 0),
    [emissions],
  );

  const evidenceCount = project.evidencesCount ?? evidence.length;
  const labCount = project.labCount ?? labs.length;
  const batchesRunCount = project.batchesRun || apiBatches.length;

  const projectAnalyses = labs.filter((l) => analyses[l.id]);

  const downloadEvidence = async (it: EvidenceItem) => {
    const authToken = token ?? getStoredSession().token;
    const base = import.meta.env.VITE_API_BASE_URL?.replace(/\/$/, "") ?? "";

    const rawIdCandidates = [
      it.documents?.[0]?.id,
      ...((it.documents ?? []).map((doc) => doc.id)),
      it.id,
    ];

    const documentIds = [...new Set(
      rawIdCandidates
        .map((value) => String(value ?? "").trim())
        .filter((value) => /^\d+$/.test(value) && Number(value) > 0),
    )];

    if (documentIds.length === 0) {
      toast.error("Unable to download this file because the document id is missing.");
      return;
    }

    const endpointCandidates = documentIds.flatMap((documentId) => {
      const relative = `/api/evidence-documents/${documentId}`;
      if (!base) return [relative];
      return [`${base}${relative}`, relative];
    });

    let lastError: Error | null = null;

    for (const endpoint of endpointCandidates) {
      try {
        const response = await fetch(endpoint, {
          method: "GET",
          headers: authToken ? { Authorization: `Bearer ${authToken}` } : undefined,
        });

        if (!response.ok) {
          const errorText = await response.text().catch(() => "");
          throw new Error(errorText || `Download failed (${response.status})`);
        }

        const blob = await response.blob();
        const disposition = response.headers.get("content-disposition") ?? "";
        const matchedFileName = disposition.match(/filename=\"?([^\";]+)\"?/i)?.[1];
        const fallbackId = endpoint.match(/\/(\d+)$|$/)?.[1] ?? "document";
        const downloadName = matchedFileName || it.fileName || `evidence-${fallbackId}`;

        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = downloadName;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(url);
        return;
      } catch (error) {
        lastError = error instanceof Error ? error : new Error("Unable to download evidence.");
      }
    }

    toast.error(lastError?.message ?? "Unable to download evidence.");
  };

  const downloadAllEvidence = async (items: EvidenceItem[]) => {
    for (const item of items) {
      await downloadEvidence(item);
    }
  };

  const exportBatchCsv = (batch: { code: string; runDate: string; id: string }, rows: Array<Record<string, string | number | boolean | null | undefined>>) => {
    const filename = `${sanitizeFileName(batch.code || "batch")}.csv`;
    downloadCsv(filename, rows);
  };

  const buildLocalBatchCsvRows = (batchCode: string, runDate: string, entries: BatchDataEntry[], currentPathway: Pathway) =>
    entries.map((entry) => {
      const base = { batchCode, timestamp: entry.timestamp };
      if (currentPathway === "liquid_co2") {
        return { ...base, "CO₂ injected (g)": (entry as LiquidCo2Entry).co2InjectedG };
      }

      const carbon = entry as CarbonatedWaterEntry;
      return {
        ...base,
        "Water used (m³)": carbon.waterUsed,
        "Initial pH": carbon.initialPh,
        "Final pH": carbon.finalPh,
        "Initial dCO₂ (ppm)": carbon.initialDissolvedCo2,
        "Final dCO₂ (ppm)": carbon.finalDissolvedCo2,
        "Initial T (°C)": carbon.initialTemp,
        "Final T (°C)": carbon.finalTemp,
        "Initial P (bars)": carbon.initialPressure,
        "Final P (bars)": carbon.finalPressure,
        "Initial flow (l/min)": carbon.initialFlowRate,
        "Final flow (l/min)": carbon.finalFlowRate,
        "Energy (kWh)": carbon.energyUsed,
      };
    });

  const buildSyncedBatchCsvRows = (batch: BatchSyncItem, fallbackRunDate: string) =>
    batch.batchData.map((entry, index) => ({
      batchCode: batch.batchCode,
      "Entry": index + 1,
      "Water volume (l)": entry.totalWaterVolume,
      "Influent pressure PT101 (bars)": entry.influentPressurePT101,
      "Influent flow FT101 (l/min)": entry.influentFlowRateFT101,
      "Influent pH AIT101": entry.influentPhAIT101,
      "Influent dCO₂ AT101 (ppm)": entry.influentDissolvedCo2AT101,
      "CO₂ mass flow FIT101 (g/min)": entry.co2MassFlowFIT101,
      "Effluent flow FT102 (l/min)": entry.effluentFlowFT102,
      "Effluent flow FT103 (l/min)": entry.effluentFlowFT103,
      "Effluent dCO₂ AT102 (ppm)": entry.effluentDissolvedCo2AT102,
      "Effluent pH AIT103": entry.effluentPhAIT103,
      "Injected CO₂ (g)": entry.injectedCo2,
      "Dissolved CO₂ (ppm)": entry.dissolvedCo2,
      "Energy (kWh)": entry.energy,
      "CO₂ weight (kg)": entry.co2Weight,
      "Runtime (s)": entry.systemRuntime,
      timestamp: entry.timestamp,
    }));

  return (
    <AppShell title={project.name}>
      <div className="space-y-6">
        <div className="space-y-2">
          <Link to="/projects" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-3 w-3" /> All projects
          </Link>
          <div className="flex items-center gap-3 flex-wrap">
            <h2 className="text-2xl font-semibold tracking-tight">{project.name}</h2>
            <Badge variant={project.category === "industrial" ? "default" : "secondary"}>
              {project.category === "industrial" ? "Industrial · " + (project.registry ?? "") : "Internal test"}
            </Badge>
            <Badge variant="outline">{project.status}</Badge>
            <Badge variant="outline" className="ml-auto">
              Pathway: {pathway === "liquid_co2" ? "Liquid CO₂" : "Carbonated water"}
            </Badge>
            {can("projects:edit") && (
              <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
                <DialogTrigger asChild>
                  <Button size="sm" variant="outline"><Settings2 className="h-4 w-4 mr-1" /> Settings</Button>
                </DialogTrigger>
                <ProjectSettingsDialog
                  pathway={pathway}
                  onSave={(p) => { persistPathway(p); setSettingsOpen(false); toast.success("Project settings saved"); }}
                />
              </Dialog>
            )}
          </div>
          <div className="text-sm text-muted-foreground">
            {project.code} · {project.location} · started {project.startDate}
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-4">
          <MiniStat label="Batches run" value={String(batchesRunCount)} />
          <MiniStat label="Removals (tCO₂e)" value={Number(project.emissionsAvoidedTco2e ?? 0).toLocaleString()} />
          <MiniStat label="Evidence docs" value={String(evidenceCount)} />
          <MiniStat label="Lab results" value={String(labCount)} />
        </div>

        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList className="h-auto w-full flex-wrap justify-start gap-1">
            <TabsTrigger value="operations">Operations</TabsTrigger>
            <TabsTrigger value="batches">Carbonation cycle data</TabsTrigger>
            <TabsTrigger value="concrete-batches">Concrete batch data</TabsTrigger>
            <TabsTrigger value="evidence">Evidence</TabsTrigger>
            <TabsTrigger value="lab">Lab results</TabsTrigger>
            <TabsTrigger value="emissions">Emissions</TabsTrigger>
          </TabsList>

          <TabsContent value="operations" className="mt-4">
            <Card>
              <CardHeader>
                <CardTitle>Operational sensor data</CardTitle>
                <CardDescription>
                  Latest readings from batch {latestOperationBatch?.code ?? "—"}
                  {latestOperationReading?.timestamp ? ` · ${latestOperationReading.timestamp}` : ""}
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-4 md:grid-cols-3 text-sm">
                <SensorTile
                  label="Injected CO₂"
                  value={formatOperationValue(latestOperationReading?.injectedCo2 ?? latestOperationBatch?.apiBatch?.co2Injected, "g")}
                />
                <SensorTile
                  label="Dissolved CO₂"
                  value={formatOperationValue(
                    latestOperationReading?.effluentDissolvedCo2AT102 ??
                      latestOperationReading?.dissolvedCo2 ??
                      latestOperationBatch?.apiBatch?.dissolvedCo2,
                    "ppm",
                  )}
                />
                <SensorTile label="Residence time" value={latestOperationReading?.systemRuntime || "—"} />
                <SensorTile
                  label="Pressure"
                  value={formatOperationValue(latestOperationReading?.influentPressurePT101, "bar")}
                />
                <SensorTile
                  label="Temperature"
                  value={formatOperationValue(
                    latestOperationBatch?.apiBatch?.initialTemp != null && latestOperationBatch.apiBatch.finalTemp != null
                      ? (latestOperationBatch.apiBatch.initialTemp + latestOperationBatch.apiBatch.finalTemp) / 2
                      : undefined,
                    "°C",
                  )}
                />
                <SensorTile label="Avg pH" value={formatOperationValue(averagePh, "")} />
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="batches" className="mt-4">
              <Card>
                <CardHeader className="flex flex-row items-center justify-between">
                  <div>
                    <CardTitle>Carbonation cycle data</CardTitle>
                    <CardDescription>Every batch supports lab result and supporting document uploads.</CardDescription>
                  </div>
                  {can("projects:edit") && (
                    <Dialog open={addOpen} onOpenChange={setAddOpen}>
                      <DialogTrigger asChild>
                        <Button size="sm"><Plus className="h-4 w-4 mr-1" /> Add batch</Button>
                      </DialogTrigger>
                      <AddBatchDialog
                        projectId={project.id}
                        createdBy={user.name}
                        onAdd={(b) => {
                          persistExtra([b, ...extraBatches]);
                          setAddOpen(false);
                          toast.success(`Batch ${b.code} added`);
                        }}
                      />
                    </Dialog>
                  )}
                </CardHeader>
                <CardContent>
                  <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center">
                    <div className="relative flex-1 sm:max-w-sm">
                      <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        value={batchSearch}
                        onChange={(event) => {
                          setBatchSearch(event.target.value);
                          setBatchPage(1);
                        }}
                        placeholder="Search batch code..."
                        aria-label="Search batches by batch code"
                        className="pl-9"
                      />
                    </div>
                    <Select
                      value={batchSortOrder}
                      onValueChange={(value) => {
                        setBatchSortOrder(value);
                        setBatchPage(1);
                      }}
                    >
                      <SelectTrigger className="sm:w-48" aria-label="Sort batches by date">
                        <SelectValue placeholder="Newest first" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="newest">Newest first</SelectItem>
                        <SelectItem value="oldest">Oldest first</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-8"></TableHead>
                        <TableHead>Batch</TableHead>
                        <TableHead className="text-right">Fines (kg)</TableHead>
                        <TableHead className="text-right">Coarse (kg)</TableHead>
                        <TableHead className="text-right">Biochar (kg)</TableHead>
                        <TableHead className="text-right">Cement (kg)</TableHead>
                        <TableHead className="text-right">Water (kg)</TableHead>
                        <TableHead className="text-right">Admixture (kg)</TableHead>
                        <TableHead>Created by</TableHead>
                        <TableHead>Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {visibleBatches.map((b) => {
                        const isOpen = !!expanded[b.id];
                        const backendBatchId = b.apiBatch?.backendId;
                        const syncedBatch = backendBatchId ? syncedBatchDetails[backendBatchId] : undefined;
                        const entries = batchData[b.id] ?? (b.apiBatch ? mapApiBatchToEntries(b.apiBatch, pathway) : []);
                        return (
                          <Fragment key={b.id}>
                            <TableRow>
                              <TableCell className="w-8 p-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const nextOpen = !isOpen;
                                    setExpanded((s) => ({ ...s, [b.id]: nextOpen }));
                                    if (nextOpen && backendBatchId && !syncedBatch) {
                                      void loadSyncedBatch(backendBatchId);
                                    }
                                  }}
                                  className="rounded p-0.5 hover:bg-muted"
                                  aria-label={isOpen ? "Collapse" : "Expand"}
                                >
                                  {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                                </button>
                              </TableCell>
                              <TableCell className="font-medium">{b.code}</TableCell>
                              <TableCell className="text-right">{b.finesKg ?? "—"}</TableCell>
                              <TableCell className="text-right">{b.coarseKg ?? "—"}</TableCell>
                              <TableCell className="text-right">{b.biocharKg ?? "—"}</TableCell>
                              <TableCell className="text-right">{b.cementKg ?? "—"}</TableCell>
                              <TableCell className="text-right">{b.waterKg ?? "—"}</TableCell>
                              <TableCell className="text-right">{b.admixtureKg ?? "—"}</TableCell>
                              <TableCell>{b.createdBy}</TableCell>
                              <TableCell><Badge variant="default">Complete</Badge></TableCell>
                            </TableRow>
                            {isOpen && (
                              <TableRow className="bg-muted/30 hover:bg-muted/30">
                                <TableCell colSpan={10} className="p-4">
                                  {syncedBatch ? (
                                    <SyncedBatchDataPanel
                                      batch={syncedBatch}
                                      onDownload={() => exportBatchCsv(b, buildSyncedBatchCsvRows(syncedBatch, b.runDate))}
                                    />
                                  ) : backendBatchId && batchDetailLoading[backendBatchId] ? (
                                    <div className="flex items-center gap-2 text-sm text-muted-foreground">
                                      <Loader2 className="h-4 w-4 animate-spin" />
                                      Loading batch readings...
                                    </div>
                                  ) : backendBatchId && batchDetailErrors[backendBatchId] ? (
                                    <div className="flex flex-col items-start gap-2 text-sm">
                                      <p className="text-destructive">{batchDetailErrors[backendBatchId]}</p>
                                      <Button variant="outline" size="sm" onClick={() => void loadSyncedBatch(backendBatchId)}>
                                        Retry
                                      </Button>
                                    </div>
                                  ) : backendBatchId ? (
                                    <Button variant="outline" size="sm" onClick={() => void loadSyncedBatch(backendBatchId)}>
                                      Load batch readings
                                    </Button>
                                  ) : (
                                    <BatchDataPanel
                                      pathway={pathway}
                                      entries={entries}
                                      canEdit={can("projects:edit")}
                                      onAdd={() => setEntryDialogBatch(b.id)}
                                      onDownload={() => exportBatchCsv(b, buildLocalBatchCsvRows(b.code, b.runDate, entries, pathway))}
                                    />
                                  )}
                                </TableCell>
                              </TableRow>
                            )}
                          </Fragment>
                        );
                      })}
                      {filteredBatches.length === 0 && (
                        <TableRow><TableCell colSpan={10} className="text-center text-muted-foreground">{allBatches.length === 0 ? "No batches yet." : "No batches match your search or filter."}</TableCell></TableRow>
                      )}
                    </TableBody>
                  </Table>
                  <div className="mt-4 flex flex-col gap-3 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
                    <span>
                      {filteredBatches.length === 0
                        ? "0 batches"
                        : `Showing ${(currentBatchPage - 1) * BATCH_PAGE_SIZE + 1}-${Math.min(currentBatchPage * BATCH_PAGE_SIZE, filteredBatches.length)} of ${filteredBatches.length} batches`}
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="outline"
                        size="icon"
                        aria-label="Previous batch page"
                        disabled={currentBatchPage === 1}
                        onClick={() => setBatchPage(currentBatchPage - 1)}
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </Button>
                      <span className="min-w-20 text-center">Page {currentBatchPage} of {batchPageCount}</span>
                      <Button
                        variant="outline"
                        size="icon"
                        aria-label="Next batch page"
                        disabled={currentBatchPage === batchPageCount}
                        onClick={() => setBatchPage(currentBatchPage + 1)}
                      >
                        <ChevronRight className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
              <Dialog open={entryDialogBatch !== null} onOpenChange={(o) => !o && setEntryDialogBatch(null)}>
                {entryDialogBatch && (
                  <AddBatchDataDialog
                    pathway={pathway}
                    onAdd={(entry) => {
                      addBatchEntry(entryDialogBatch, entry);
                      setEntryDialogBatch(null);
                      toast.success("Batch data entry added");
                    }}
                  />
                )}
              </Dialog>
            </TabsContent>

          <TabsContent value="concrete-batches" className="mt-4">
            <Card>
              <CardHeader>
                <CardTitle>Concrete batch data</CardTitle>
                <CardDescription>Concrete production records reported by the batch printer.</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Date</TableHead>
                        <TableHead>Batch number</TableHead>
                        <TableHead>Truck number</TableHead>
                        <TableHead>Time</TableHead>
                        <TableHead>Timestamp</TableHead>
                        <TableHead className="text-right">Cycle</TableHead>
                        <TableHead className="text-right">Cycle seconds</TableHead>
                        <TableHead className="text-right">Sand (kg)</TableHead>
                        <TableHead className="text-right">Aggregate 10 mm (kg)</TableHead>
                        <TableHead className="text-right">Aggregate 20 mm (kg)</TableHead>
                        <TableHead className="text-right">Cement 1 (kg)</TableHead>
                        <TableHead className="text-right">Cement 2 (kg)</TableHead>
                        <TableHead className="text-right">Water (kg)</TableHead>
                        <TableHead className="text-right">Admixture (kg)</TableHead>
                        <TableHead className="text-right">Total (kg)</TableHead>
                        <TableHead>Carbonated</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {printerDataError ? (
                        <TableRow>
                          <TableCell colSpan={16} className="text-center text-destructive">
                            {printerDataError}
                          </TableCell>
                        </TableRow>
                      ) : isLoadingPrinterData ? (
                        <TableRow>
                          <TableCell colSpan={16} className="text-center text-muted-foreground">
                            Loading concrete batch data...
                          </TableCell>
                        </TableRow>
                      ) : batchPrinterData.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={16} className="text-center text-muted-foreground">
                            No concrete batch data available.
                          </TableCell>
                        </TableRow>
                      ) : (
                        batchPrinterData.map((batch, index) => (
                          <TableRow key={`${batch.batchNumber ?? "batch"}-${batch.timestamp ?? index}-${batch.cycleNumber}`}>
                            <TableCell className="whitespace-nowrap">{batch.date ?? "—"}</TableCell>
                            <TableCell className="font-medium">{batch.batchNumber ?? "—"}</TableCell>
                            <TableCell>{batch.truckNumber ?? "—"}</TableCell>
                            <TableCell className="whitespace-nowrap">{batch.time ?? "—"}</TableCell>
                            <TableCell className="whitespace-nowrap">{batch.timestamp ?? "—"}</TableCell>
                            <TableCell className="text-right">{batch.cycleNumber}</TableCell>
                            <TableCell className="text-right">{batch.cycleSeconds}</TableCell>
                            <TableCell className="text-right">{formatOperationValue(batch.sand ?? undefined, "")}</TableCell>
                            <TableCell className="text-right">{formatOperationValue(batch.aggregate10mm ?? undefined, "")}</TableCell>
                            <TableCell className="text-right">{formatOperationValue(batch.aggregate20mm ?? undefined, "")}</TableCell>
                            <TableCell className="text-right">{formatOperationValue(batch.cement1 ?? undefined, "")}</TableCell>
                            <TableCell className="text-right">{formatOperationValue(batch.cement2 ?? undefined, "")}</TableCell>
                            <TableCell className="text-right">{formatOperationValue(batch.water ?? undefined, "")}</TableCell>
                            <TableCell className="text-right">{formatOperationValue(batch.admixture ?? undefined, "")}</TableCell>
                            <TableCell className="text-right">{formatOperationValue(batch.total ?? undefined, "")}</TableCell>
                            <TableCell>{batch.carbonated ? "Yes" : "No"}</TableCell>
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="evidence" className="mt-4 space-y-4">
            {DEPARTMENTS.map((d) => {
              const items = evidence.filter((e) => e.department === d.key);
              return (
                <Card key={d.key}>
                  <CardHeader className="flex flex-row items-center justify-between">
                    <div>
                      <CardTitle className="text-base">{d.label}</CardTitle>
                      <CardDescription>{items.length} document(s)</CardDescription>
                    </div>
                    {items.length > 0 && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={!!downloadingEvidenceDeptKeys[d.key]}
                        onClick={async () => {
                          setDownloadingEvidenceDeptKeys((state) => ({ ...state, [d.key]: true }));
                          try {
                            await downloadAllEvidence(items);
                          } finally {
                            setDownloadingEvidenceDeptKeys((state) => ({ ...state, [d.key]: false }));
                          }
                        }}
                      >
                        {downloadingEvidenceDeptKeys[d.key] ? (
                          <Loader2 className="h-4 w-4 mr-1 animate-spin" />
                        ) : (
                          <Download className="h-4 w-4 mr-1" />
                        )}
                        {downloadingEvidenceDeptKeys[d.key] ? "Downloading..." : "Download all"}
                      </Button>
                    )}
                  </CardHeader>
                  <CardContent>
                    {items.length === 0 ? (
                      <p className="text-sm text-muted-foreground">No documents submitted.</p>
                    ) : (
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Document</TableHead>
                            <TableHead>File</TableHead>
                            <TableHead>Uploaded by</TableHead>
                            <TableHead>Date</TableHead>
                            <TableHead>Status</TableHead>
                            <TableHead className="text-right">Action</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {items.map((e) => (
                            <TableRow key={e.id}>
                              <TableCell className="font-medium">{e.documentType}</TableCell>
                              <TableCell>{e.fileName}</TableCell>
                              <TableCell>{e.uploadedBy}</TableCell>
                              <TableCell>{e.uploadedAt}</TableCell>
                              <TableCell>
                                <Badge variant={e.status === "verified" ? "default" : e.status === "pending" ? "secondary" : "destructive"}>{e.status}</Badge>
                              </TableCell>
                              <TableCell className="text-right">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={!!downloadingEvidenceIds[e.id]}
                                  onClick={async () => {
                                    setDownloadingEvidenceIds((state) => ({ ...state, [e.id]: true }));
                                    try {
                                      await downloadEvidence(e);
                                    } finally {
                                      setDownloadingEvidenceIds((state) => ({ ...state, [e.id]: false }));
                                    }
                                  }}
                                >
                                  {downloadingEvidenceIds[e.id] ? (
                                    <Loader2 className="h-4 w-4 mr-1 animate-spin" />
                                  ) : (
                                    <Download className="h-4 w-4 mr-1" />
                                  )}
                                  {downloadingEvidenceIds[e.id] ? "Downloading..." : "Download"}
                                </Button>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </TabsContent>

          <TabsContent value="lab" className="mt-4">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle>Lab results</CardTitle>
                <div className="flex gap-2">
                  {projectAnalyses.length > 0 && (
                    <Button variant="outline" size="sm" onClick={() => projectAnalyses.forEach((l) => {
                      const a = analyses[l.id];
                      if (a) downloadAnalysis(l, a);
                    })}>
                      <Download className="h-4 w-4 mr-1" /> Download all analyses
                    </Button>
                  )}
                  {labs.length > 0 && (
                    <Button variant="outline" size="sm" onClick={() => labs.forEach(downloadLabResult)}>
                      <Download className="h-4 w-4 mr-1" /> Download all reports
                    </Button>
                  )}
                </div>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader><TableRow>
                    <TableHead>Test</TableHead><TableHead>Batch</TableHead><TableHead>Lab</TableHead><TableHead>Sampled</TableHead><TableHead>Result</TableHead><TableHead>Status</TableHead><TableHead>Analysis</TableHead><TableHead className="text-right">Actions</TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    {labs.map((l) => {
                      const a = analyses[l.id];
                      return (
                        <TableRow key={l.id}>
                          <TableCell className="font-medium">{l.testName}</TableCell>
                          <TableCell>{l.batchId ?? "—"}</TableCell>
                          <TableCell>{l.labName}</TableCell>
                          <TableCell>{l.sampleDate}</TableCell>
                          <TableCell>{l.result}</TableCell>
                          <TableCell><Badge variant={l.status === "reported" ? "default" : "secondary"}>{l.status}</Badge></TableCell>
                          <TableCell>
                            {a ? (
                              <div className="flex items-center gap-1.5 text-xs">
                                <FlaskConical className="h-3.5 w-3.5 text-primary" />
                                <span className="truncate max-w-40" title={a.fileName}>{a.fileName}</span>
                              </div>
                            ) : (
                              <span className="text-xs text-muted-foreground">No analysis</span>
                            )}
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="flex justify-end gap-1">
                              {a && (
                                <Button size="sm" variant="outline" onClick={() => downloadAnalysis(l, a)}>
                                  <Download className="h-4 w-4 mr-1" /> Analysis
                                </Button>
                              )}
                              <Button size="sm" variant="outline" onClick={() => downloadLabResult(l)}>
                                <Download className="h-4 w-4 mr-1" /> Report
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                    {labs.length === 0 && <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground">No lab results yet.</TableCell></TableRow>}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="emissions" className="mt-4">
            <Card>
              <CardHeader>
                <CardTitle>Emissions activities</CardTitle>
                <CardDescription>Emissions activities recorded for this project.</CardDescription>
              </CardHeader>
              <CardContent>
                {emissionsError && (
                  <p role="alert" className="mb-3 text-sm text-destructive">
                    {emissionsError}
                  </p>
                )}
                <p className="mb-4 text-sm font-medium">
                  Total project emissions:{" "}
                  {totalProjectEmissionsKgCo2e.toLocaleString(undefined, { maximumFractionDigits: 3 })} kgCO₂e
                </p>
                <Table>
                  <TableHeader><TableRow>
                    <TableHead>Scope</TableHead><TableHead>Activity</TableHead><TableHead>Period</TableHead><TableHead className="text-right">kgCO₂e</TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    {emissions.map((e) => (
                      <TableRow key={e.id}>
                        <TableCell><Badge variant={e.scope === "removals" ? "default" : "outline"}>{e.scope}</Badge></TableCell>
                        <TableCell>{e.activity}</TableCell>
                        <TableCell>{e.period}</TableCell>
                        <TableCell className="text-right font-medium">
                          {e.emissionsKgCo2e === null
                            ? "Pending"
                            : e.emissionsKgCo2e.toLocaleString(undefined, { maximumFractionDigits: 3 })}
                        </TableCell>
                      </TableRow>
                    ))}
                    {emissions.length === 0 && <TableRow><TableCell colSpan={4} className="text-center text-muted-foreground">{isLoadingEmissions ? "Loading emissions…" : "No emissions activities."}</TableCell></TableRow>}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </AppShell>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <Card>
      <CardContent className="pt-6">
        <div className="text-xs uppercase tracking-wider text-muted-foreground">{label}</div>
        <div className="text-xl font-semibold mt-1">{value}</div>
      </CardContent>
    </Card>
  );
}

function SensorTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-lg font-semibold mt-1">{value}</div>
    </div>
  );
}

function findProjectById(projectId: string) {
  return getProjectsCache().find((project) => project.id === projectId);
}

function AddBatchDialog({
  projectId,
  createdBy,
  onAdd,
}: {
  projectId: string;
  createdBy: string;
  onAdd: (b: ExtraBatch) => void;
}) {
  const [code, setCode] = useState("");
  const [runDate, setRunDate] = useState(new Date().toISOString().slice(0, 10));
  const [fines, setFines] = useState("");
  const [coarse, setCoarse] = useState("");
  const [biochar, setBiochar] = useState("");
  const [cement, setCement] = useState("");
  const [water, setWater] = useState("");
  const [admixture, setAdmixture] = useState("");

  const num = (s: string) => (s.trim() === "" ? undefined : Number(s));

  const submit = () => {
    if (!code.trim() || !fines || !coarse || !cement || !water) {
      toast.error("Fill batch code, fines, coarse, cement and water");
      return;
    }
    onAdd({
      id: `bx_${Date.now()}`,
      projectId,
      code: code.trim(),
      runDate,
      timestamp: new Date().toISOString(),
      finesKg: Number(fines),
      coarseKg: Number(coarse),
      biocharKg: num(biochar),
      cementKg: Number(cement),
      waterKg: Number(water),
      admixtureKg: num(admixture),
      createdBy,
      status: "complete",
    });
  };

  return (
    <DialogContent className="max-w-lg">
      <DialogHeader>
        <DialogTitle>Add batch</DialogTitle>
        <DialogDescription>Record mix design and process parameters for a new batch.</DialogDescription>
      </DialogHeader>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Batch code" value={code} onChange={setCode} placeholder="B-014-025" />
        <Field label="Run date" type="date" value={runDate} onChange={setRunDate} />
        <Field label="Fines (kg)" type="number" value={fines} onChange={setFines} />
        <Field label="Coarse (kg)" type="number" value={coarse} onChange={setCoarse} />
        <Field label="Biochar (kg, optional)" type="number" value={biochar} onChange={setBiochar} />
        <Field label="Cement (kg)" type="number" value={cement} onChange={setCement} />
        <Field label="Water (kg)" type="number" value={water} onChange={setWater} />
        <Field label="Admixture (kg, optional)" type="number" value={admixture} onChange={setAdmixture} />
      </div>
      <DialogFooter>
        <Button onClick={submit}>Add batch</Button>
      </DialogFooter>
    </DialogContent>
  );
}

function Field({
  label, value, onChange, type = "text", placeholder,
}: {
  label: string; value: string; onChange: (v: string) => void; type?: string; placeholder?: string;
}) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <Input type={type} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function downloadLabResult(it: LabResult) {
  const project = findProjectById(it.projectId);
  const content =
    `Zen Carbon — Lab Result (mock)\n` +
    `==============================\n\n` +
    `Test name:      ${it.testName}\n` +
    `Project:        ${project?.code ?? it.projectId} — ${project?.name ?? ""}\n` +
    `Batch:          ${it.batchId ?? "—"}\n` +
    `Lab name:       ${it.labName}\n` +
    `Sample date:    ${it.sampleDate}\n` +
    `Report date:    ${it.reportDate || "—"}\n` +
    `Result:         ${it.result}\n` +
    `Status:         ${it.status}\n` +
    `Reference id:   ${it.id}\n\n` +
    `This is a placeholder for the original lab report, provided so\n` +
    `reviewers can counter-check submissions before sending them to Isometric.\n`;
  const blob = new Blob([content], { type: "text/plain" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${it.testName}_${it.id}.txt`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function downloadAnalysis(l: LabResult, a: Analysis) {
  const project = findProjectById(l.projectId);
  const content =
    `Zen Carbon — Lab Result Analysis (mock)\n` +
    `=====================================\n\n` +
    `Analysis file: ${a.fileName}\n` +
    `Test:          ${l.testName}\n` +
    `Project:       ${project?.code ?? l.projectId} — ${project?.name ?? ""}\n` +
    `Batch:         ${l.batchId ?? "—"}\n` +
    `Lab:           ${l.labName}\n` +
    `Result:        ${l.result}\n` +
    `Status:        ${l.status}\n` +
    `Author:        ${a.author}\n` +
    `Uploaded on:   ${a.uploadedOn}\n\n` +
    `Summary:\n${a.summary}\n\n` +
    (a.keyFindings ? `Key findings:\n${a.keyFindings}\n\n` : "") +
    (a.recommendation ? `Recommendation:\n${a.recommendation}\n\n` : "") +
    `This is a placeholder for the uploaded analysis record, provided so\n` +
    `reviewers can counter-check the analysis before verification.\n`;
  const blob = new Blob([content], { type: "text/plain" });
  const url = URL.createObjectURL(blob);
  const el = document.createElement("a");
  el.href = url;
  el.download = `analysis_${l.testName.replace(/[^a-z0-9]/gi, "_").toLowerCase()}_${l.id}.txt`;
  document.body.appendChild(el);
  el.click();
  el.remove();
  URL.revokeObjectURL(url);
}
function ProjectSettingsDialog({ pathway, onSave }: { pathway: Pathway; onSave: (p: Pathway) => void }) {
  const [p, setP] = useState<Pathway>(pathway);
  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Project settings</DialogTitle>
        <DialogDescription>Choose the mineralisation pathway used by this project. This controls which batch data is captured.</DialogDescription>
      </DialogHeader>
      <div className="space-y-3">
        <Label>Pathway</Label>
        <RadioGroup value={p} onValueChange={(v) => setP(v as Pathway)} className="space-y-2">
          <div className="flex items-start gap-2 rounded-md border p-3">
            <RadioGroupItem value="liquid_co2" id="pw-liquid" className="mt-0.5" />
            <div>
              <Label htmlFor="pw-liquid" className="font-medium">Liquid CO₂</Label>
              <p className="text-xs text-muted-foreground">Records amount of CO₂ injected and timestamp per event.</p>
            </div>
          </div>
          <div className="flex items-start gap-2 rounded-md border p-3">
            <RadioGroupItem value="carbonated_water" id="pw-water" className="mt-0.5" />
            <div>
              <Label htmlFor="pw-water" className="font-medium">Carbonated water</Label>
              <p className="text-xs text-muted-foreground">Records water use, pH, dissolved CO₂, temperature, pressure, flow rate and energy.</p>
            </div>
          </div>
        </RadioGroup>
      </div>
      <DialogFooter>
        <Button onClick={() => onSave(p)}>Save settings</Button>
      </DialogFooter>
    </DialogContent>
  );
}

function BatchDataPanel({
  pathway, entries, canEdit, onAdd, onDownload,
}: {
  pathway: Pathway;
  entries: BatchDataEntry[];
  canEdit: boolean;
  onAdd: () => void;
  onDownload: () => void;
}) {
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="text-xs uppercase tracking-wider text-muted-foreground">
          Batch data · {pathway === "liquid_co2" ? "Liquid CO₂" : "Carbonated water"}
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={onDownload}>
            <Download className="h-3.5 w-3.5 mr-1" /> CSV
          </Button>
          {canEdit && (
            <Button size="sm" variant="outline" onClick={onAdd}>
              <Plus className="h-3.5 w-3.5 mr-1" /> Add entry
            </Button>
          )}
        </div>
      </div>
      <div className="rounded-md border bg-background overflow-x-auto">
        {pathway === "liquid_co2" ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-right">CO₂ injected (g)</TableHead>
                <TableHead>Timestamp</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {entries.length === 0 && (
                <TableRow><TableCell colSpan={2} className="text-center text-muted-foreground text-xs">No entries yet.</TableCell></TableRow>
              )}
              {(entries as LiquidCo2Entry[]).map((e) => (
                <TableRow key={e.id}>
                  <TableCell className="text-right">{e.co2InjectedG}</TableCell>
                  <TableCell>{e.timestamp}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="text-right">Water used (m³)</TableHead>
                <TableHead className="text-right">Initial pH</TableHead>
                <TableHead className="text-right">Final pH</TableHead>
                <TableHead className="text-right">Initial dCO₂ (ppm)</TableHead>
                <TableHead className="text-right">Final dCO₂ (ppm)</TableHead>
                <TableHead className="text-right">Initial T (°C)</TableHead>
                <TableHead className="text-right">Final T (°C)</TableHead>
                <TableHead className="text-right">Initial P (bars)</TableHead>
                <TableHead className="text-right">Final P (bars)</TableHead>
                <TableHead className="text-right">Initial flow (l/min)</TableHead>
                <TableHead className="text-right">Final flow (l/min)</TableHead>
                <TableHead className="text-right">Energy (kWh)</TableHead>
                <TableHead>Timestamps</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {entries.length === 0 && (
                <TableRow><TableCell colSpan={13} className="text-center text-muted-foreground text-xs">No entries yet.</TableCell></TableRow>
              )}
              {(entries as CarbonatedWaterEntry[]).map((e) => (
                <TableRow key={e.id}>
                  <TableCell className="text-right"><BatchReadingValue field="waterUsed" value={e.waterUsed} /></TableCell>
                  <TableCell className="text-right"><BatchReadingValue field="initialPh" value={e.initialPh} /></TableCell>
                  <TableCell className="text-right"><BatchReadingValue field="finalPh" value={e.finalPh} /></TableCell>
                  <TableCell className="text-right"><BatchReadingValue field="initialDissolvedCo2" value={e.initialDissolvedCo2} /></TableCell>
                  <TableCell className="text-right"><BatchReadingValue field="finalDissolvedCo2" value={e.finalDissolvedCo2} /></TableCell>
                  <TableCell className="text-right"><BatchReadingValue field="initialTemp" value={e.initialTemp} /></TableCell>
                  <TableCell className="text-right"><BatchReadingValue field="finalTemp" value={e.finalTemp} /></TableCell>
                  <TableCell className="text-right"><BatchReadingValue field="initialPressure" value={e.initialPressure} /></TableCell>
                  <TableCell className="text-right"><BatchReadingValue field="finalPressure" value={e.finalPressure} /></TableCell>
                  <TableCell className="text-right"><BatchReadingValue field="initialFlowRate" value={e.initialFlowRate} /></TableCell>
                  <TableCell className="text-right"><BatchReadingValue field="finalFlowRate" value={e.finalFlowRate} /></TableCell>
                  <TableCell className="text-right"><BatchReadingValue field="energyUsed" value={e.energyUsed} /></TableCell>
                  <TableCell>{e.timestamp}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
    </div>
  );
}

function SyncedBatchDataPanel({ batch, onDownload }: { batch: BatchSyncItem; onDownload: () => void }) {
  const columns: Array<{ key: keyof BatchDataSyncEntry; label: string }> = [
    { key: "totalWaterVolume", label: "Water volume (l)" },
    { key: "influentPressurePT101", label: "Influent pressure PT101 (bars)" },
    { key: "influentFlowRateFT101", label: "Influent flow FT101 (l/min)" },
    { key: "influentPhAIT101", label: "Influent pH AIT101" },
    { key: "influentDissolvedCo2AT101", label: "Influent dCO₂ AT101 (ppm)" },
    { key: "co2MassFlowFIT101", label: "CO₂ mass flow FIT101 (g/min)" },
    { key: "effluentFlowFT102", label: "Effluent flow FT102 (l/min)" },
    { key: "effluentFlowFT103", label: "Effluent flow FT103 (l/min)" },
    { key: "effluentDissolvedCo2AT102", label: "Effluent dCO₂ AT102 (ppm)" },
    { key: "effluentPhAIT103", label: "Effluent pH AIT103" },
    { key: "injectedCo2", label: "Injected CO₂ (g)" },
    { key: "dissolvedCo2", label: "Dissolved CO₂ (ppm)" },
    { key: "energy", label: "Energy (kWh)" },
    { key: "co2Weight", label: "CO₂ weight (kg)" },
    { key: "systemRuntime", label: "Runtime (s)" },
    { key: "timestamp", label: "Timestamp" },
  ];

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
          <span>CO2 injected: {batch.co2Injected || "-"}</span>
          <span>Started: {batch.startTime || "-"}</span>
          <span>Ended: {batch.endTime || "-"}</span>
        </div>
        <Button size="sm" variant="outline" onClick={onDownload}>
          <Download className="h-3.5 w-3.5 mr-1" /> CSV
        </Button>
      </div>
      <div className="overflow-x-auto rounded-md border bg-background">
        <Table>
          <TableHeader>
            <TableRow>
              {columns.map((column) => <TableHead key={column.key} className="whitespace-nowrap">{column.label}</TableHead>)}
            </TableRow>
          </TableHeader>
          <TableBody>
            {batch.batchData.length === 0 && (
              <TableRow><TableCell colSpan={columns.length} className="text-center text-xs text-muted-foreground">No synchronized entries yet.</TableCell></TableRow>
            )}
            {batch.batchData.map((entry, index) => (
              <TableRow key={`${entry.timestamp}-${index}`}>
                {columns.map((column) => (
                  <TableCell key={column.key} className="whitespace-nowrap">
                    {typeof entry[column.key] === "number" ? (
                      <BatchReadingValue field={column.key} value={entry[column.key] as number} />
                    ) : (
                      entry[column.key]
                    )}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

function AddBatchDataDialog({ pathway, onAdd }: { pathway: Pathway; onAdd: (e: BatchDataEntry) => void }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [ts, setTs] = useState(new Date().toISOString().slice(0, 16));
  const set = (k: string) => (v: string) => setValues((s) => ({ ...s, [k]: v }));
  const n = (k: string) => Number(values[k] ?? "");

  const submit = () => {
    if (pathway === "liquid_co2") {
      if (!values.co2InjectedG) { toast.error("Enter CO₂ injected"); return; }
      onAdd({ id: `e_${Date.now()}`, co2InjectedG: n("co2InjectedG"), timestamp: ts });
    } else {
      const required = ["waterUsed","initialPh","finalPh","initialDissolvedCo2","finalDissolvedCo2","initialTemp","finalTemp","initialPressure","finalPressure","initialFlowRate","finalFlowRate","energyUsed"];
      for (const k of required) {
        if (values[k] === undefined || values[k] === "") { toast.error("Fill all fields"); return; }
      }
      onAdd({
        id: `e_${Date.now()}`,
        waterUsed: n("waterUsed"),
        initialPh: n("initialPh"),
        finalPh: n("finalPh"),
        initialDissolvedCo2: n("initialDissolvedCo2"),
        finalDissolvedCo2: n("finalDissolvedCo2"),
        initialTemp: n("initialTemp"),
        finalTemp: n("finalTemp"),
        initialPressure: n("initialPressure"),
        finalPressure: n("finalPressure"),
        initialFlowRate: n("initialFlowRate"),
        finalFlowRate: n("finalFlowRate"),
        energyUsed: n("energyUsed"),
        timestamp: ts,
      });
    }
  };

  return (
    <DialogContent className="max-w-lg">
      <DialogHeader>
        <DialogTitle>Add batch data entry</DialogTitle>
        <DialogDescription>{pathway === "liquid_co2" ? "Liquid CO₂ pathway" : "Carbonated water pathway"}</DialogDescription>
      </DialogHeader>
      {pathway === "liquid_co2" ? (
        <div className="grid grid-cols-2 gap-3">
          <Field label="CO₂ injected (g)" type="number" value={values.co2InjectedG ?? ""} onChange={set("co2InjectedG")} />
          <Field label="Timestamp" type="datetime-local" value={ts} onChange={setTs} />
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 max-h-[60vh] overflow-y-auto pr-1">
          <Field label="Water used" type="number" value={values.waterUsed ?? ""} onChange={set("waterUsed")} />
          <Field label="Initial pH" type="number" value={values.initialPh ?? ""} onChange={set("initialPh")} />
          <Field label="Final pH" type="number" value={values.finalPh ?? ""} onChange={set("finalPh")} />
          <Field label="Initial dissolved CO₂" type="number" value={values.initialDissolvedCo2 ?? ""} onChange={set("initialDissolvedCo2")} />
          <Field label="Final dissolved CO₂" type="number" value={values.finalDissolvedCo2 ?? ""} onChange={set("finalDissolvedCo2")} />
          <Field label="Initial temperature" type="number" value={values.initialTemp ?? ""} onChange={set("initialTemp")} />
          <Field label="Final temperature" type="number" value={values.finalTemp ?? ""} onChange={set("finalTemp")} />
          <Field label="Initial pressure" type="number" value={values.initialPressure ?? ""} onChange={set("initialPressure")} />
          <Field label="Final pressure" type="number" value={values.finalPressure ?? ""} onChange={set("finalPressure")} />
          <Field label="Initial flow rate" type="number" value={values.initialFlowRate ?? ""} onChange={set("initialFlowRate")} />
          <Field label="Final flow rate" type="number" value={values.finalFlowRate ?? ""} onChange={set("finalFlowRate")} />
          <Field label="Energy used" type="number" value={values.energyUsed ?? ""} onChange={set("energyUsed")} />
          <Field label="Timestamp" type="datetime-local" value={ts} onChange={setTs} />
        </div>
      )}
      <DialogFooter>
        <Button onClick={submit}>Add entry</Button>
      </DialogFooter>
    </DialogContent>
  );
}
