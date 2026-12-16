import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { AppShell } from "@/components/app-shell";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAuth } from "@/lib/auth";
import { useProjects } from "@/lib/projects-context";
import { fetchBatchPrinterDataApi, type BatchPrinterData } from "@/lib/batches-api";
import { Boxes, CalendarDays, Factory, Hash, Package, Search } from "lucide-react";

export const Route = createFileRoute("/client")({
  component: ClientDashboard,
});

type DatePeriod = "all" | "today" | "last7" | "last30" | "thisMonth" | "custom";

function toDateInputValue(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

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
            <div className="mt-1 text-lg font-semibold sm:text-xl">{value}</div>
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
  const [datePeriod, setDatePeriod] = useState<DatePeriod>("all");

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
  const periodBatchData = batchPrinterData.filter(
    (batch) =>
      (!startDate || (batch.date != null && batch.date >= startDate)) &&
      (!endDate || (batch.date != null && batch.date <= endDate)),
  );
  const normalizedSearch = searchTerm.trim().toLocaleLowerCase();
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
  const batchCount = periodBatchData.length;
  const datePeriodLabel =
    datePeriod === "custom" && (startDate || endDate)
      ? `${startDate || "Any date"} to ${endDate || "Any date"}`
      : {
          all: "All dates",
          today: "Today",
          last7: "Last 7 days",
          last30: "Last 30 days",
          thisMonth: "This month",
          custom: "Custom range",
        }[datePeriod];

  const handleDatePeriodChange = (value: string) => {
    if (value === "all") {
      setDatePeriod("all");
      setStartDate("");
      setEndDate("");
      return;
    }
    if (value === "custom") {
      setDatePeriod("custom");
      return;
    }
    if (value !== "today" && value !== "last7" && value !== "last30" && value !== "thisMonth") return;
    setDatePeriod(value);

    const today = new Date();
    const end = toDateInputValue(today);
    let start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    if (value === "last7") start.setDate(start.getDate() - 6);
    if (value === "last30") start.setDate(start.getDate() - 29);
    if (value === "thisMonth") start = new Date(today.getFullYear(), today.getMonth(), 1);
    setStartDate(toDateInputValue(start));
    setEndDate(end);
  };

  const resetFilters = () => {
    setSearchTerm("");
    setDatePeriod("all");
    setStartDate("");
    setEndDate("");
  };

  return (
    <AppShell title="Client Dashboard">
      <div className="space-y-6">
        <div>
          <div className="text-sm text-muted-foreground">Welcome, {user.name.split(" ")[0]}</div>
          <h2 className="text-2xl font-semibold tracking-tight">Your material usage</h2>
          <p className="text-sm text-muted-foreground mt-1">
            Review material totals and batch records for your selected period.
          </p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Batch production data</CardTitle>
            <CardDescription>Search records or choose a period to see material totals and batch details.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid gap-3 md:grid-cols-[minmax(12rem,0.7fr)_minmax(16rem,1.3fr)]">
              <div className="space-y-1.5">
                <label htmlFor="batch-period" className="text-sm font-medium">Date period</label>
                <Select value={datePeriod} onValueChange={handleDatePeriodChange}>
                  <SelectTrigger id="batch-period" aria-label="Date period">
                    <CalendarDays className="mr-2 h-4 w-4 text-muted-foreground" />
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All dates</SelectItem>
                    <SelectItem value="today">Today</SelectItem>
                    <SelectItem value="last7">Last 7 days</SelectItem>
                    <SelectItem value="last30">Last 30 days</SelectItem>
                    <SelectItem value="thisMonth">This month</SelectItem>
                    <SelectItem value="custom">Custom range</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="batch-search" className="text-sm font-medium">Search records</label>
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    id="batch-search"
                    className="pl-9"
                    value={searchTerm}
                    onChange={(event) => setSearchTerm(event.target.value)}
                    placeholder="Batch number, truck or material"
                  />
                </div>
              </div>
            </div>

            {datePeriod === "custom" && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label htmlFor="batch-start-date" className="text-sm font-medium">From</label>
                  <Input
                    id="batch-start-date"
                    type="date"
                    max={endDate || undefined}
                    value={startDate}
                    onChange={(event) => setStartDate(event.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="batch-end-date" className="text-sm font-medium">To</label>
                  <Input
                    id="batch-end-date"
                    type="date"
                    min={startDate || undefined}
                    value={endDate}
                    onChange={(event) => setEndDate(event.target.value)}
                  />
                </div>
              </div>
            )}

            <section aria-label={`Material totals for ${datePeriodLabel}`} className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">Material totals · {datePeriodLabel}</h3>
                <span className="text-xs text-muted-foreground">
                  Showing {filteredBatchData.length} of {periodBatchData.length} records
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Stat
                  label="Cement used"
                  value={`${formatQuantity(cementUsed)} kg`}
                  hint="Cement 1 + Cement 2"
                  icon={Factory}
                />
                <Stat
                  label="Aggregates used"
                  value={`${formatQuantity(aggregatesUsed)} kg`}
                  hint="Sand + both aggregate sizes"
                  icon={Boxes}
                  accent="green"
                />
                <Stat
                  label="Admixture used"
                  value={`${formatQuantity(admixtureUsed)} kg`}
                  hint="Total for this period"
                  icon={Package}
                  accent="amber"
                />
                <Stat
                  label="Batch records"
                  value={batchCount.toLocaleString("en-KE")}
                  hint="Production cycles"
                  icon={Hash}
                />
              </div>
            </section>

            {batchDataError ? (
              <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
                {batchDataError}
              </div>
            ) : isLoadingBatchData ? (
              <div className="rounded-md border p-8 text-center text-sm text-muted-foreground">Loading batch records…</div>
            ) : filteredBatchData.length === 0 ? (
              <div className="rounded-md border p-8 text-center">
                <p className="font-medium">No batch records found</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {batchPrinterData.length === 0
                    ? "There are no batch printer records yet."
                    : "Try another date period or adjust your search."}
                </p>
                {(searchTerm || datePeriod !== "all") && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="mt-3 text-sm font-medium text-primary underline-offset-4 hover:underline"
                  >
                    Clear filters
                  </button>
                )}
              </div>
            ) : (
              <>
                <div className="space-y-3 md:hidden">
                  {filteredBatchData.map((batch, index) => (
                    <article
                      key={`${batch.batchNumber ?? "batch"}-${batch.timestamp ?? index}-${batch.cycleNumber}`}
                      className="rounded-lg border bg-card p-4 shadow-sm"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h4 className="truncate font-semibold">{batch.batchNumber ?? "Unnumbered batch"}</h4>
                          <p className="mt-1 text-sm text-muted-foreground">
                            {batch.date ?? "Date unavailable"}{batch.truckNumber ? ` · Truck ${batch.truckNumber}` : ""}
                          </p>
                        </div>
                        <Badge variant={batch.carbonated ? "default" : "secondary"}>
                          {batch.carbonated ? "Carbonated" : "Not carbonated"}
                        </Badge>
                      </div>
                      <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
                        <div>
                          <div className="text-xs text-muted-foreground">Cement</div>
                          <div className="font-medium">{formatQuantity((batch.cement1 ?? 0) + (batch.cement2 ?? 0))} kg</div>
                        </div>
                        <div>
                          <div className="text-xs text-muted-foreground">Aggregates</div>
                          <div className="font-medium">
                            {formatQuantity((batch.sand ?? 0) + (batch.aggregate10mm ?? 0) + (batch.aggregate20mm ?? 0))} kg
                          </div>
                        </div>
                        <div>
                          <div className="text-xs text-muted-foreground">Admixture</div>
                          <div className="font-medium">{batch.admixture == null ? "—" : `${formatQuantity(batch.admixture)} kg`}</div>
                        </div>
                        <div>
                          <div className="text-xs text-muted-foreground">Cycle / time</div>
                          <div className="font-medium">{batch.cycleNumber} · {batch.time ?? "—"}</div>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>

                <div className="hidden overflow-x-auto md:block">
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
                    {filteredBatchData.map((batch, index) => (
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
                    ))}
                </TableBody>
              </Table>
                </div>
              </>
            )}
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