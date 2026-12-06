import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { requireStaff } from "@/lib/auth/session";
import { addCompetence } from "@/lib/dates";
import { formatBRL, formatCompetence, formatDate, formatDocument, formatPercent, formatPhone } from "@/lib/format";
import { cn } from "@/lib/utils";
import { change } from "@/server/core/finance-report";
import { getMonthlyReport } from "@/server/finance-report";
import { getSettings } from "@/server/settings";
import { kindLabel } from "../../../_lib/constants";
import { PrintButton } from "../../_components/print-button";

const isPeriod = (v: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const monthOnly = (period: string) => formatCompetence(period).replace(/ de \d{4}$/, "");

const dot: Record<string, string> = {
  mint: "bg-emerald-600",
  brass: "bg-amber-500",
  red: "bg-red-600",
  frost: "bg-sky-600",
  ice: "bg-sky-600",
  steel: "bg-slate-400",
  violet: "bg-violet-600",
};

export async function generateMetadata({ params }: PageProps<"/admin/financeiro/resumos/[periodo]/imprimir">): Promise<Metadata> {
  const { periodo } = await params;
  return { title: isPeriod(periodo) ? `Imprimir resumo de ${formatCompetence(periodo)}` : "Imprimir resumo" };
}

function versus(current: number, previous: number) {
  const c = change(current, previous);
  if (c == null || c === 0) return null;
  return `${c > 0 ? "+" : "−"}${formatPercent(Math.abs(c))}`;
}

/** Versão para impressão / PDF do resumo mensal, com o cabeçalho da empresa. */
export default async function PrintReportPage({ params }: PageProps<"/admin/financeiro/resumos/[periodo]/imprimir">) {
  await requireStaff();
  const { periodo } = await params;
  if (!isPeriod(periodo)) notFound();
  const [report, settings] = await Promise.all([getMonthlyReport(periodo), getSettings()]);
  if (!report) notFound();
  const d = report.data;
  const b = d.billing;
  const address = [settings.address, [settings.city, settings.state].filter(Boolean).join("/")].filter(Boolean).join(", ");
  const prevMonth = monthOnly(d.previous.period);
  const share = (v: number, of: number) => (of > 0 ? formatPercent(v / of) : "—");

  return (
    <>
      <style>{`
        @media print {
          @page { size: A4; margin: 12mm; }
          body * { visibility: hidden !important; }
          #report-sheet, #report-sheet * { visibility: visible !important; }
          #report-sheet { position: absolute; left: 0; top: 0; width: 100%; box-shadow: none !important; border: 0 !important; padding: 0 !important; }
          #report-sheet section { break-inside: avoid; }
        }
      `}</style>

      <div className="no-print mb-6 flex flex-wrap items-center justify-between gap-3">
        <Link
          href={`/admin/financeiro/resumos/${periodo}`}
          className="inline-flex items-center gap-1 text-sm text-steel transition-colors hover:text-frost"
        >
          <ChevronLeft className="size-4" />
          Voltar ao resumo
        </Link>
        <PrintButton />
      </div>

      <article
        id="report-sheet"
        className="mx-auto max-w-[210mm] rounded-xl bg-white p-6 text-[12.5px] leading-relaxed text-slate-800 shadow-2xl light:shadow-[0_25px_50px_-12px_var(--shade)] light:ring-1 light:ring-rime sm:p-10"
      >
        <header className="flex flex-col gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-center gap-4">
            <Image src="/brand/emblem-256.webp" alt="" width={52} height={52} className="rounded-full" />
            <div>
              <p className="text-lg font-semibold text-slate-900">{settings.companyName}</p>
              {settings.document && <p className="text-slate-500">CNPJ {formatDocument(settings.document)}</p>}
              {address && <p className="text-slate-500">{address}</p>}
              {settings.phone && <p className="text-slate-500">{formatPhone(settings.phone)}</p>}
            </div>
          </div>
          <div className="sm:text-right">
            <p className="text-sm text-slate-500">Resumo financeiro</p>
            <p className="text-2xl font-semibold text-slate-900">{capitalize(formatCompetence(periodo))}</p>
            <p className="text-slate-500">Gerado em {formatDate(report.generatedAt)}</p>
          </div>
        </header>

        {/* Caixa */}
        <section className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-slate-200 bg-slate-200 mt-5 sm:grid-cols-4">
          {[
            { label: "Recebido", value: d.cash.received, vs: versus(d.cash.received, d.previous.received) },
            { label: "Pago", value: d.cash.paid, vs: versus(d.cash.paid, d.previous.paid) },
            { label: "Resultado", value: d.cash.result, vs: d.cash.margin != null ? `margem ${formatPercent(d.cash.margin)}` : null },
            { label: "Saldo no fim do mês", value: d.cash.closingBalance, vs: `início ${formatBRL(d.cash.openingBalance)}` },
          ].map((k) => (
            <div key={k.label} className="bg-white px-4 py-3">
              <p className="text-xs text-slate-500">{k.label}</p>
              <p className={cn("whitespace-nowrap text-lg font-semibold tabular-nums", k.value < 0 ? "text-red-700" : "text-slate-900")}>
                {formatBRL(k.value)}
              </p>
              {k.vs && (
                <p className="text-xs text-slate-500">
                  {k.vs}
                  {k.label === "Recebido" || k.label === "Pago" ? ` sobre ${prevMonth}` : ""}
                </p>
              )}
            </div>
          ))}
        </section>

        {d.highlights.length > 0 && (
          <section className="mt-5">
            <h2 className="mb-2 text-sm font-semibold text-slate-900">Destaques</h2>
            <ul className="space-y-1.5">
              {d.highlights.map((h) => (
                <li key={h.text} className="flex gap-2.5">
                  <span className={cn("mt-[0.45rem] size-1.5 shrink-0 rounded-full", dot[h.tone] ?? "bg-slate-400")} aria-hidden />
                  {h.text}
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* DRE */}
        <section className="mt-6 grid gap-6 sm:grid-cols-2">
          <div>
            <h2 className="mb-2 text-sm font-semibold text-slate-900">Receitas</h2>
            <Lines rows={d.revenueByCategory.map((r) => ({ name: r.name, total: r.total }))} total={d.cash.received} empty="Nenhum recebimento no mês." />
            {d.revenueByKind.length > 1 && (
              <p className="mt-2 text-xs text-slate-500">
                Por tipo: {d.revenueByKind.map((k) => `${kindLabel[k.kind] ?? k.kind} ${share(k.total, d.cash.received)}`).join(", ")}.
              </p>
            )}
          </div>
          <div>
            <h2 className="mb-2 text-sm font-semibold text-slate-900">Despesas</h2>
            <Lines rows={d.expenseByCategory} total={d.cash.paid} empty="Nenhum pagamento no mês." />
          </div>
        </section>

        {/* Cobrança e inadimplência */}
        <section className="mt-6 grid gap-6 sm:grid-cols-2">
          <div>
            <h2 className="mb-2 text-sm font-semibold text-slate-900">Contas que venceram no mês</h2>
            {b.billedCount === 0 ? (
              <p className="text-slate-500">Nenhuma conta venceu no mês.</p>
            ) : (
              <table className="w-full border-collapse">
                <tbody>
                  <Row label={`Total (${b.billedCount === 1 ? "1 conta" : `${b.billedCount} contas`})`} value={formatBRL(b.billed)} strong />
                  <Row label="Pago até o vencimento" value={formatBRL(b.paidOnTime)} note={share(b.paidOnTime, b.billed)} />
                  <Row label="Pago com atraso" value={formatBRL(b.paidLate)} note={share(b.paidLate, b.billed)} />
                  <Row label="Ainda em aberto" value={formatBRL(b.open)} note={share(b.open, b.billed)} />
                </tbody>
              </table>
            )}
            {d.recovered.amount > 0 && (
              <p className="mt-2 text-xs text-slate-500">
                Recuperado no mês: {formatBRL(d.recovered.amount)} de {d.recovered.count === 1 ? "1 conta vencida" : `${d.recovered.count} contas vencidas`}.
              </p>
            )}
          </div>
          <div>
            <h2 className="mb-2 text-sm font-semibold text-slate-900">Inadimplência no fim do mês</h2>
            <table className="w-full border-collapse">
              <tbody>
                <Row
                  label="Do que venceu no mês"
                  value={d.delinquency.rate != null ? formatPercent(d.delinquency.rate) : "—"}
                  note={d.previous.delinquencyRate != null ? `${prevMonth} ${formatPercent(d.previous.delinquencyRate)}` : undefined}
                />
                <Row
                  label={`Total em atraso (${d.delinquency.count === 1 ? "1 conta" : `${d.delinquency.count} contas`})`}
                  value={formatBRL(d.delinquency.total)}
                  strong
                />
                {d.delinquency.aging
                  .filter((a) => a.count > 0)
                  .map((a) => (
                    <Row key={a.label} label={a.label} value={formatBRL(a.amount)} note={a.count === 1 ? "1 conta" : `${a.count} contas`} />
                  ))}
              </tbody>
            </table>
          </div>
        </section>

        {d.delinquency.topDebtors.length > 0 && (
          <section className="mt-6">
            <h2 className="mb-2 text-sm font-semibold text-slate-900">Maiores devedores</h2>
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-slate-300 text-left text-xs text-slate-500">
                  <th className="py-1.5 pr-2 font-medium">Cliente</th>
                  <th className="py-1.5 pr-2 text-right font-medium">Contas</th>
                  <th className="py-1.5 pr-2 text-right font-medium">Atraso</th>
                  <th className="py-1.5 text-right font-medium">Valor</th>
                </tr>
              </thead>
              <tbody>
                {d.delinquency.topDebtors.map((t) => (
                  <tr key={`${t.customerId}-${t.name}`} className="border-b border-slate-100">
                    <td className="py-1.5 pr-2 text-slate-900">{t.name}</td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">{t.invoices}</td>
                    <td className="whitespace-nowrap py-1.5 pr-2 text-right tabular-nums">{t.daysOverdue === 1 ? "1 dia" : `${t.daysOverdue} dias`}</td>
                    <td className="whitespace-nowrap py-1.5 text-right tabular-nums">{formatBRL(t.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {/* Recorrência e próximo mês */}
        <section className="mt-6 grid gap-6 sm:grid-cols-2">
          <div>
            <h2 className="mb-2 text-sm font-semibold text-slate-900">Receita recorrente</h2>
            <table className="w-full border-collapse">
              <tbody>
                <Row label={`Contratos ativos (${d.recurring.activeContracts})`} value={`${formatBRL(d.recurring.mrr)} por mês`} strong />
                <Row label={`Novos (${d.recurring.newContracts})`} value={d.recurring.newContracts ? `+${formatBRL(d.recurring.newMrr)}` : "—"} />
                <Row label={`Encerrados (${d.recurring.endedContracts})`} value={d.recurring.endedContracts ? `−${formatBRL(d.recurring.endedMrr)}` : "—"} />
              </tbody>
            </table>
          </div>
          <div>
            <h2 className="mb-2 text-sm font-semibold text-slate-900">Previsto para {monthOnly(addCompetence(periodo, 1))}</h2>
            <table className="w-full border-collapse">
              <tbody>
                <Row label={`A receber (${d.outlook.toReceiveCount})`} value={formatBRL(d.outlook.toReceive)} />
                <Row label={`A pagar (${d.outlook.toPayCount})`} value={formatBRL(d.outlook.toPay)} />
                <Row label="Diferença" value={formatBRL(d.outlook.toReceive - d.outlook.toPay)} strong />
              </tbody>
            </table>
          </div>
        </section>

        <footer className="mt-8 border-t border-slate-200 pt-3 text-xs text-slate-500">
          Regime de caixa: entradas e saídas pela data do pagamento. Inadimplência considera as contas vencidas e sem pagamento no primeiro dia do mês
          seguinte.
        </footer>
      </article>
    </>
  );
}

function Lines({ rows, total, empty }: { rows: { name: string; total: number }[]; total: number; empty: string }) {
  if (!rows.length) return <p className="text-slate-500">{empty}</p>;
  return (
    <table className="w-full border-collapse">
      <tbody>
        {rows.map((r) => (
          <Row key={r.name} label={r.name} value={formatBRL(r.total)} note={total > 0 ? formatPercent(r.total / total) : undefined} />
        ))}
        <Row label="Total" value={formatBRL(total)} strong />
      </tbody>
    </table>
  );
}

function Row({ label, value, note, strong }: { label: string; value: string; note?: string; strong?: boolean }) {
  return (
    <tr className={cn("border-b", strong ? "border-slate-300 font-semibold text-slate-900" : "border-slate-100")}>
      <td className="py-1.5 pr-2">{label}</td>
      <td className="w-14 whitespace-nowrap py-1.5 pr-2 text-right text-xs font-normal tabular-nums text-slate-500">{note}</td>
      <td className="whitespace-nowrap py-1.5 text-right tabular-nums">{value}</td>
    </tr>
  );
}
