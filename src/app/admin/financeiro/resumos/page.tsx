import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { BarChart } from "@/components/charts/bar-chart";
import { EmptyState } from "@/components/system/empty-state";
import { PageHeader } from "@/components/system/page-header";
import { Panel } from "@/components/system/panel";
import { toneBg } from "@/components/system/tone-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireStaff } from "@/lib/auth/session";
import { addCompetence, todayISO } from "@/lib/dates";
import { formatBRL, formatCompetence, formatDate, formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";
import { listMonthlyReports } from "@/server/finance-report";
import { getSettings } from "@/server/settings";
import { GenerateReportDialog } from "./_components/generate-report-dialog";

export const metadata: Metadata = { title: "Resumos mensais" };

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const shortMonth = (period: string) => {
  const [y, m] = period.split("-").map(Number);
  const s = new Intl.DateTimeFormat("pt-BR", { month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 15))).replace(".", "");
  return `${capitalize(s)}/${String(y).slice(2)}`;
};

export default async function ReportsPage() {
  await requireStaff();
  const today = todayISO();
  const [reports, settings] = await Promise.all([listMonthlyReports(24), getSettings()]);
  const closable = Array.from({ length: 12 }, (_, i) => addCompetence(today.slice(0, 7), -(i + 1)));
  const latest = reports[0];
  const chart = [...reports]
    .slice(0, 12)
    .reverse()
    .map((r) => ({ mes: shortMonth(r.period), entradas: r.data.cash.received, saidas: r.data.cash.paid }));

  return (
    <>
      <PageHeader
        title="Resumos mensais"
        description={`Todo dia ${settings.monthlyReportDay} o sistema fecha o mês anterior: caixa, resultado, inadimplência e receita recorrente. Cada resumo fica salvo para comparar.`}
        actions={<GenerateReportDialog months={closable} existing={reports.map((r) => r.period)} />}
      />

      {!latest ? (
        <Panel>
          <EmptyState
            title="Nenhum resumo ainda"
            description={`O primeiro resumo sai sozinho no dia ${settings.monthlyReportDay}. Se quiser ver agora, gere o do mês passado.`}
          />
        </Panel>
      ) : (
        <>
          <Link
            href={`/admin/financeiro/resumos/${latest.period}`}
            className="glass frost-edge group block rounded-2xl p-5 transition-colors hover:bg-ice/5 sm:p-6"
          >
            <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
              <div className="min-w-0">
                <p className="text-xs text-steel">Último resumo</p>
                <h2 className="font-display text-silver-brushed mt-1 text-xl font-semibold tracking-[0.02em]">
                  {capitalize(formatCompetence(latest.period))}
                </h2>
                <ul className="mt-3 space-y-1.5">
                  {latest.data.highlights.slice(0, 3).map((h) => (
                    <li key={h.text} className="flex gap-2.5 text-sm text-silver/90">
                      <span className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", toneBg[h.tone])} aria-hidden />
                      {h.text}
                    </li>
                  ))}
                </ul>
              </div>
              <dl className="grid shrink-0 grid-cols-2 gap-x-8 gap-y-3 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4">
                <Figure label="Recebido" value={formatBRL(latest.data.cash.received)} />
                <Figure label="Pago" value={formatBRL(latest.data.cash.paid)} />
                <Figure
                  label="Resultado"
                  value={formatBRL(latest.data.cash.result)}
                  className={latest.data.cash.result < 0 ? "text-gauge-red" : "text-mint"}
                />
                <Figure
                  label="Inadimplência"
                  value={latest.data.delinquency.rate != null ? formatPercent(latest.data.delinquency.rate) : "—"}
                />
              </dl>
            </div>
            <p className="mt-4 inline-flex items-center gap-1 text-sm text-ice group-hover:text-frost">
              Ver resumo completo
              <ChevronRight className="size-4" />
            </p>
          </Link>

          {chart.length > 1 && (
            <Panel title="Entradas e saídas por mês" description="Regime de caixa, a partir dos resumos salvos" className="mt-6">
              <BarChart
                data={chart}
                xKey="mes"
                format="brl"
                height={240}
                series={[
                  { key: "entradas", label: "Entradas" },
                  { key: "saidas", label: "Saídas" },
                ]}
              />
            </Panel>
          )}

          <Panel flush className="mt-6" title="Histórico">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="border-rime hover:bg-transparent">
                    <TableHead className="pl-5">Mês</TableHead>
                    <TableHead className="text-right">Recebido</TableHead>
                    <TableHead className="text-right">Pago</TableHead>
                    <TableHead className="text-right">Resultado</TableHead>
                    <TableHead className="hidden text-right md:table-cell">Margem</TableHead>
                    <TableHead className="hidden text-right lg:table-cell">Inadimplência</TableHead>
                    <TableHead className="hidden text-right lg:table-cell">Receita recorrente</TableHead>
                    <TableHead className="hidden xl:table-cell">Gerado em</TableHead>
                    <TableHead className="pr-5">
                      <span className="sr-only">Abrir</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {reports.map((r) => {
                    const d = r.data;
                    return (
                      <TableRow key={r.period} className="group border-rime hover:bg-ice/[0.03]">
                        <TableCell className="pl-5">
                          <Link href={`/admin/financeiro/resumos/${r.period}`} className="text-sm font-medium text-silver hover:text-frost">
                            {capitalize(formatCompetence(r.period))}
                          </Link>
                        </TableCell>
                        <TableCell className="text-right text-sm tabular-nums text-silver">{formatBRL(d.cash.received)}</TableCell>
                        <TableCell className="text-right text-sm tabular-nums text-silver/90">{formatBRL(d.cash.paid)}</TableCell>
                        <TableCell className={cn("text-right text-sm font-medium tabular-nums", d.cash.result < 0 ? "text-gauge-red" : "text-mint")}>
                          {formatBRL(d.cash.result)}
                        </TableCell>
                        <TableCell className="hidden text-right text-sm tabular-nums text-steel md:table-cell">
                          {d.cash.margin != null ? formatPercent(d.cash.margin) : "—"}
                        </TableCell>
                        <TableCell className="hidden text-right text-sm tabular-nums text-steel lg:table-cell">
                          {d.delinquency.rate != null ? formatPercent(d.delinquency.rate) : "—"}
                        </TableCell>
                        <TableCell className="hidden text-right text-sm tabular-nums text-steel lg:table-cell">{formatBRL(d.recurring.mrr)}</TableCell>
                        <TableCell className="hidden text-sm text-steel xl:table-cell">{formatDate(r.generatedAt)}</TableCell>
                        <TableCell className="pr-5 text-right">
                          <Link
                            href={`/admin/financeiro/resumos/${r.period}`}
                            className="inline-grid size-8 place-items-center rounded-md text-steel hover:bg-ice/10 hover:text-frost"
                            aria-label={`Abrir resumo de ${formatCompetence(r.period)}`}
                          >
                            <ChevronRight className="size-4" />
                          </Link>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          </Panel>
        </>
      )}
    </>
  );
}

function Figure({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div>
      <dt className="text-xs text-steel">{label}</dt>
      <dd className={cn("readout mt-0.5 whitespace-nowrap text-lg font-semibold text-silver", className)}>{value}</dd>
    </div>
  );
}
