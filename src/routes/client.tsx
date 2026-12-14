import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { AppShell } from "@/components/app-shell";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAuth } from "@/lib/auth";
import { useProjects } from "@/lib/projects-context";
import { fetchBatchPrinterDataApi, type BatchPrinterData } from "@/lib/batches-api";
import { Boxes, Factory, Package } from "lucide-react";

export const Route = createFileRoute("/client")({
  component: ClientDashboard,
});

const CEMENT_SAVINGS_KG = 68.4;

function Stat({
  label,
  value,
  hint,
  icon: Icon,
  accent = "primary",
}: {
  label: string;
  value: string;
  hint?: string;
  icon: React.ComponentType<{ className?: string }>;
  accent?: "primary" | "green" | "amber";
}) {
  const colors =
    accent === "green"
      ? "bg-emerald-500/10 text-emerald-600"
      : accent === "amber"
      ? "bg-amber-500/10 text-amber-600"
      : "bg-primary/10 text-primary";
  return (
    <Card>
      <CardContent className="pt-6">
        <div className="flex items-start justify-between">
          <div>
            <div className="text-xs uppercase tracking-wider text-muted-foreground">{label}</div>
            <div className="text-2xl font-semibold mt-1">{value}</div>
            {hint && <div className="text-xs text-muted-foreground mt-1">{hint}</div>}
          </div>
          <div className={`h-10 w-10 rounded-md flex items-center justify-center ${colors}`}>
            <Icon className="h-5 w-5" />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

function ClientDashboard() {
  const { user } = useAuth();
  const { projects } = useProjects();
  const [batchPrinterData, setBatchPrinterData] = useState<BatchPrinterData[]>([]);
  const [isLoadingBatchData, setIsLoadingBatchData] = useState(true);
  const [batchDataError, setBatchDataError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");

  useEffect(() => {
    let isCurrent = true;

    void fetchBatchPrinterDataApi()
      .then((data) => {
        if (isCurrent) setBatchPrinterData(data);
      })
      .catch((loadError: unknown) => {
        if (isCurrent) {
          setBatchDataError(loadError instanceof Error ? loadError.message : "Unable to load batch printer data.");
        }
      })
      .finally(() => {
        if (isCurrent) setIsLoadingBatchData(false);
      });

    return () => {
      isCurrent = false;
    };
  }, []);

  const formatQuantity = (value: number) =>
    new Intl.NumberFormat("en-KE", { maximumFractionDigits: 2 }).format(value);
  const industrialProjects = projects.filter((p) => p.category === "industrial");
  const hasInvalidDateRange = Boolean(startDate && endDate && startDate > endDate);
  const periodBatchData = hasInvalidDateRange
    ? []
    : batchPrinterData.filter(
        (batch) =>
          (!startDate || (batch.date != null && batch.date >= startDate)) &&
          (!endDate || (batch.date != null && batch.date <= endDate)),
      );
  const normalizedSearch = searchTerm.trim().toLocaleLowerCase();
  const periodLabel = startDate || endDate ? `${startDate || "Any date"} to ${endDate || "Any date"}` : "All dates";
  const filteredBatchData = periodBatchData.filter((batch) => {
    if (!normalizedSearch) return true;
    return [...Object.values(batch), batch.carbonated ? "yes" : "no"].some((value) =>
      String(value ?? "").toLocaleLowerCase().includes(normalizedSearch),
    );
  });
  const aggregatesUsed = periodBatchData.reduce(
    (total, batch) => total + (batch.sand ?? 0) + (batch.aggregate10mm ?? 0) + (batch.aggregate20mm ?? 0),
    0,
  );
  const cementUsed = periodBatchData.reduce(
    (total, batch) => total + (batch.cement1 ?? 0) + (batch.cement2 ?? 0),
    0,
  );
  const admixtureUsed = periodBatchData.reduce((total, batch) => total + (batch.admixture ?? 0), 0);

  return (
    <AppShell title="Client Dashboard">
      <div className="space-y-6">
        <div>
          <div className="text-sm text-muted-foreground">Welcome, {user.name.split(" ")[0]}</div>
          <h2 className="text-2xl font-semibold tracking-tight">Your cement impact</h2>
          <p className="text-sm text-muted-foreground mt-1">
            Review cement savings and material usage across your batch production.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          <Stat
            label="Cement saved"
            value={`${CEMENT_SAVINGS_KG} kg`}
            hint="Reported cement savings"
            icon={Factory}
            accent="primary"
          />
          <Stat
            label="Aggregates used"
            value={`${formatQuantity(aggregatesUsed)} kg`}
            hint="Sand and 10 mm / 20 mm aggregates"
            icon={Boxes}
            accent="green"
          />
          <Stat
            label="Cement used"
            value={`${formatQuantity(cementUsed)} kg`}
            hint="Cement 1 and cement 2"
            icon={Package}
            accent="amber"
          />
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Batch production data</CardTitle>
            <CardDescription>Materials and cycle details reported by the batch printer</CardDescription>
          </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1">
                <p className="text-sm font-medium">
                  Period totals ({periodLabel}):
                  {" "}Cement used {formatQuantity(cementUsed)} kg · Cement saved {formatQuantity(CEMENT_SAVINGS_KG)} kg
                  {" "}· Aggregates used {formatQuantity(aggregatesUsed)} kg · Admixture used {formatQuantity(admixtureUsed)} kg
                </p>
                <p className="text-xs text-muted-foreground">Cement saved uses the existing reported value.</p>
              </div>
              <div className="grid gap-3 md:grid-cols-[minmax(16rem,1fr)_repeat(2,minmax(10rem,12rem))]">
                <div className="space-y-1">
                  <label htmlFor="batch-search" className="text-sm font-medium">Search batches</label>
                  <Input
                    id="batch-search"
                    value={searchTerm}
                    onChange={(event) => setSearchTerm(event.target.value)}
                    placeholder="Search any batch detail"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="batch-start-date" className="text-sm font-medium">From date</label>
                  <Input
                    id="batch-start-date"
                    type="date"
                    max={endDate || undefined}
                    value={startDate}
                    onChange={(event) => setStartDate(event.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="batch-end-date" className="text-sm font-medium">To date</label>
                  <Input
                    id="batch-end-date"
                    type="date"
                    min={startDate || undefined}
                    value={endDate}
                    onChange={(event) => setEndDate(event.target.value)}
                  />
                </div>
              </div>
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
                  {batchDataError ? (
                    <TableRow>
                      <TableCell colSpan={16} className="text-center text-destructive">
                        {batchDataError}
                      </TableCell>
                    </TableRow>
                  ) : isLoadingBatchData ? (
                    <TableRow>
                      <TableCell colSpan={16} className="text-center text-muted-foreground">
                        Loading batch data...
                      </TableCell>
                    </TableRow>
                  ) : hasInvalidDateRange ? (
                    <TableRow>
                      <TableCell colSpan={16} className="text-center text-muted-foreground">
                        The start date must be on or before the end date.
                      </TableCell>
                    </TableRow>
                  ) : filteredBatchData.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={16} className="text-center text-muted-foreground">
                        {batchPrinterData.length === 0
                          ? "No batch printer data available."
                          : "No batch records match the selected period or search."}
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredBatchData.map((batch, index) => (
                      <TableRow key={`${batch.batchNumber ?? "batch"}-${batch.timestamp ?? index}-${batch.cycleNumber}`}>
                        <TableCell className="whitespace-nowrap">{batch.date ?? "—"}</TableCell>
                        <TableCell className="font-medium">{batch.batchNumber ?? "—"}</TableCell>
                        <TableCell>{batch.truckNumber ?? "—"}</TableCell>
                        <TableCell className="whitespace-nowrap">{batch.time ?? "—"}</TableCell>
                        <TableCell className="whitespace-nowrap">{batch.timestamp ?? "—"}</TableCell>
                        <TableCell className="text-right">{batch.cycleNumber}</TableCell>
                        <TableCell className="text-right">{batch.cycleSeconds}</TableCell>
                        <TableCell className="text-right">{batch.sand == null ? "—" : formatQuantity(batch.sand)}</TableCell>
                        <TableCell className="text-right">{batch.aggregate10mm == null ? "—" : formatQuantity(batch.aggregate10mm)}</TableCell>
                        <TableCell className="text-right">{batch.aggregate20mm == null ? "—" : formatQuantity(batch.aggregate20mm)}</TableCell>
                        <TableCell className="text-right">{batch.cement1 == null ? "—" : formatQuantity(batch.cement1)}</TableCell>
                        <TableCell className="text-right">{batch.cement2 == null ? "—" : formatQuantity(batch.cement2)}</TableCell>
                        <TableCell className="text-right">{batch.water == null ? "—" : formatQuantity(batch.water)}</TableCell>
                        <TableCell className="text-right">{batch.admixture == null ? "—" : formatQuantity(batch.admixture)}</TableCell>
                        <TableCell className="text-right">{batch.total == null ? "—" : formatQuantity(batch.total)}</TableCell>
                        <TableCell>{batch.carbonated ? "Yes" : "No"}</TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Contributing projects</CardTitle>
            <CardDescription>Facilities delivering your Cement Savings</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {industrialProjects.map((p) => (
              <div key={p.id} className="flex items-center justify-between rounded-md border p-3">
                <div>
                  <div className="text-sm font-medium">{p.name}</div>
                  <div className="text-xs text-muted- foreground">{p.code} · {p.location}</div>
                </div>
                <div className="text-right">
                  <div className="text-sm font-medium">{p.batchesRun} batches</div>
                  <div className="mt-1 flex justify-end gap-1">
                    <Badge variant="secondary" className="capitalize">{p.status}</Badge>
                  </div>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}