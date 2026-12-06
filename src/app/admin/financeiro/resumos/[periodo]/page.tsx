import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { BarList } from "@/components/charts/bar-list";
import { PageHeader } from "@/components/system/page-header";
import { Panel } from "@/components/system/panel";
import { ReadoutBand } from "@/components/system/readout-band";
import { toneBg } from "@/components/system/tone-badge";
import { db } from "@/db";
import { user } from "@/db/schema";
import { appUrl } from "@/lib/app-url";
import { requireStaff } from "@/lib/auth/session";
import { addCompetence } from "@/lib/dates";
import { formatBRL, formatCompetence, formatDateTime, formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";
import { change, reportWhatsappText } from "@/server/core/finance-report";
import { getMonthlyReport, listMonthlyReports } from "@/server/finance-report";
import { getSettings } from "@/server/settings";
import { Dre } from "../../_components/dre";
import { kindLabel } from "../../_lib/constants";
import { ReportActions } from "../_components/report-actions";

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const monthOnly = (period: string) => formatCompetence(period).replace(/ de \d{4}$/, "");
const bandFit = "[&_.readout]:whitespace-nowrap max-md:[&_.readout]:text-xl max-md:[&>*]:px-4";
const isPeriod = (v: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(v);

function versus(current: number, previous: number, period: string) {
  const c = change(current, previous);
  if (c == null) return previous === 0 && current > 0 ? `Nada em ${monthOnly(period)}` : undefined;
  if (c === 0) return `Igual a ${monthOnly(period)}`;
  return `${c > 0 ? "+" : "−"}${formatPercent(Math.abs(c))} sobre ${monthOnly(period)}`;
}

export async function generateMetadata({ params }: PageProps<"/admin/financeiro/resumos/[periodo]">): Promise<Metadata> {
  const { periodo } = await params;
  return { title: isPeriod(periodo) ? `Resumo de ${formatCompetence(periodo)}` : "Resumo mensal" };
}

async function originText(triggeredBy: string | null, generatedAt: Date) {
  const when = formatDateTime(generatedAt);
  if (triggeredBy === "cron") return `Fechado automaticamente pela rotina em ${when}`;
  if (triggeredBy === "seed") return `Gerado na carga de demonstração em ${when}`;
  if (triggeredBy?.startsWith("manual:")) {
    const email = triggeredBy.slice(7);
    const person = await db.query.user.findFirst({ where: eq(user.email, email), columns: { name: true } });
    return `Gerado por ${person?.name ?? email} em ${when}`;
  }
  return `Gerado em ${when}`;
}

export default async function ReportPage({ params }: PageProps<"/admin/financeiro/resumos/[periodo]">) {
  await requireStaff();
  const { periodo } = await params;
  if (!isPeriod(periodo)) notFound();
  const [report, all, settings] = await Promise.all([getMonthlyReport(periodo), listMonthlyReports(36), getSettings()]);
  if (!report) notFound();
  const d = report.data;
  const periods = new Set(all.map((r) => r.period));
  const prev = addCompetence(periodo, -1);
  const next = addCompetence(periodo, 1);
  const monthLabel = formatCompetence(periodo);
  const share = reportWhatsappText(d, settings.companyName, appUrl(`/admin/financeiro/resumos/${periodo}`) || null);
  const b = d.billing;
  const pct = (v: number, of: number) => (of > 0 ? formatPercent(v / of) : undefined);

  return (
    <>
      <PageHeader
        back={{ href: "/admin/financeiro/resumos", label: "Resumos mensais" }}
        title={capitalize(monthLabel)}
        description={await originText(report.triggeredBy, report.generatedAt)}
        meta={
          <nav className="flex items-center gap-1 text-sm" aria-label="Outros meses">
            {periods.has(prev) ? (
              <Link href={`/admin/financeiro/resumos/${prev}`} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-steel hover:bg-ice/10 hover:text-frost">
                <ChevronLeft className="size-4" />
                {capitalize(monthOnly(prev))}
              </Link>
            ) : null}
            {periods.has(next) ? (
              <Link href={`/admin/financeiro/resumos/${next}`} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-steel hover:bg-ice/10 hover:text-frost">
                {capitalize(monthOnly(next))}
                <ChevronRight className="size-4" />
              </Link>
            ) : null}
          </nav>
        }
        actions={<ReportActions period={periodo} shareText={share} monthLabel={monthLabel} />}
      />

      {/* Destaques */}
      <section className="glass frost-edge mb-6 rounded-2xl p-5 sm:p-6" aria-labelledby="destaques">
        <h2 id="destaques" className="text-[0.95rem] font-semibold text-silver">
          Destaques do mês
        </h2>
        <ul className="mt-3 grid gap-x-8 gap-y-2.5 md:grid-cols-2">
          {d.highlights.map((h) => (
            <li key={h.text} className="flex gap-2.5 text-sm text-silver/90">
              <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", toneBg[h.tone])} aria-hidden />
              {h.text}
            </li>
          ))}
        </ul>
      </section>

      <ReadoutBand
        className={bandFit}
        items={[
          { label: "Recebido", value: d.cash.received, format: "brl", hint: versus(d.cash.received, d.previous.received, d.previous.period) },
          { label: "Pago", value: d.cash.paid, format: "brl", hint: versus(d.cash.paid, d.previous.paid, d.previous.period) },
          {
            label: "Resultado",
            value: d.cash.result,
            format: "brl",
            tone: d.cash.result < 0 ? "red" : d.cash.result > 0 ? "mint" : undefined,
            hint: d.cash.margin != null ? `Margem de ${formatPercent(d.cash.margin)}` : "Sem recebimentos",
          },
          {
            label: "Saldo no fim do mês",
            value: d.cash.closingBalance,
            format: "brl",
            tone: d.cash.closingBalance < 0 ? "red" : undefined,
            hint: `Começou com ${formatBRL(d.cash.openingBalance)}`,
          },
        ]}
      />

      {/* Caixa */}
      <div className="mt-6 grid gap-6 lg:grid-cols-12">
        <Panel title="DRE simplificado" description={`Receitas e despesas pagas em ${monthLabel}`} flush className="lg:col-span-7">
          <Dre revenue={d.revenueByCategory} expense={d.expenseByCategory} received={d.cash.received} paid={d.cash.paid} />
        </Panel>
        <div className="grid content-start gap-6 lg:col-span-5">
          <Panel title="Receitas por tipo">
            {d.revenueByKind.length ? (
              <BarList
                format="brl"
                items={d.revenueByKind.map((k) => ({ label: kindLabel[k.kind] ?? k.kind, value: k.total, hint: pct(k.total, d.cash.received) }))}
              />
            ) : (
              <p className="text-sm text-steel">Nenhum recebimento no mês.</p>
            )}
          </Panel>
          <Panel title="Despesas por categoria">
            {d.expenseByCategory.length ? (
              <BarList format="brl" items={d.expenseByCategory.map((c) => ({ label: c.name, value: c.total, hint: pct(c.total, d.cash.paid) }))} />
            ) : (
              <p className="text-sm text-steel">Nenhum pagamento no mês.</p>
            )}
          </Panel>
        </div>
      </div>

      {/* Cobrança */}
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Panel title="Contas que venceram no mês" description="O que foi cobrado com vencimento no mês e como foi pago, até a data do resumo">
          {b.billedCount === 0 ? (
            <p className="text-sm text-steel">Nenhuma conta venceu no mês.</p>
          ) : (
            <>
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-sm text-steel">{b.billedCount === 1 ? "1 conta" : `${b.billedCount} contas`}</span>
                <span className="readout text-xl font-semibold text-silver">{formatBRL(b.billed)}</span>
              </div>
              <div className="mt-3 flex h-2.5 overflow-hidden rounded-full bg-ice/8" role="img" aria-label="Divisão entre pago em dia, pago com atraso e em aberto">
                <span className="h-full bg-mint" style={{ width: `${(b.paidOnTime / b.billed) * 100}%` }} />
                <span className="h-full bg-brass" style={{ width: `${(b.paidLate / b.billed) * 100}%` }} />
                <span className="h-full bg-gauge-red" style={{ width: `${(b.open / b.billed) * 100}%` }} />
              </div>
              <dl className="mt-4 grid gap-3 sm:grid-cols-3">
                <Split tone="mint" label="Pago até o vencimento" value={b.paidOnTime} count={b.paidOnTimeCount} share={pct(b.paidOnTime, b.billed)} />
                <Split tone="brass" label="Pago com atraso" value={b.paidLate} count={b.paidLateCount} share={pct(b.paidLate, b.billed)} />
                <Split tone="red" label="Ainda em aberto" value={b.open} count={b.openCount} share={pct(b.open, b.billed)} />
              </dl>
            </>
          )}
          {d.recovered.amount > 0 && (
            <p className="mt-4 border-t border-rime pt-3 text-sm text-steel">
              No mês entraram <span className="text-silver">{formatBRL(d.recovered.amount)}</span> de{" "}
              {d.recovered.count === 1 ? "1 conta que estava vencida" : `${d.recovered.count} contas que estavam vencidas`}.
            </p>
          )}
        </Panel>

        <Panel
          title="Inadimplência no fim do mês"
          description={`Contas vencidas e sem pagamento em ${formatCompetence(next).replace(/^/, "1º de ")}`}
          actions={
            d.delinquency.count > 0 ? (
              <Link href="/admin/financeiro/cobranca" className="text-xs text-ice hover:text-frost">
                Cobrar agora
              </Link>
            ) : null
          }
        >
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            <div>
              <dt className="text-xs text-steel">Do que venceu no mês</dt>
              <dd className={cn("readout mt-0.5 text-xl font-semibold", d.delinquency.rate && d.delinquency.rate >= 0.1 ? "text-gauge-red" : "text-silver")}>
                {d.delinquency.rate != null ? formatPercent(d.delinquency.rate) : "—"}
              </dd>
              {d.previous.delinquencyRate != null && (
                <p className="text-xs text-steel">
                  {capitalize(monthOnly(d.previous.period))}: {formatPercent(d.previous.delinquencyRate)}
                </p>
              )}
            </div>
            <div>
              <dt className="text-xs text-steel">Total em atraso</dt>
              <dd className="readout mt-0.5 text-xl font-semibold text-silver">{formatBRL(d.delinquency.total)}</dd>
              <p className="text-xs text-steel">{d.delinquency.count === 1 ? "1 conta" : `${d.delinquency.count} contas`}</p>
            </div>
            <div>
              <dt className="text-xs text-steel">Clientes</dt>
              <dd className="readout mt-0.5 text-xl font-semibold text-silver">{d.delinquency.customers}</dd>
            </div>
          </dl>
          {d.delinquency.topDebtors.length > 0 ? (
            <div className="mt-5">
              <p className="mb-2 text-xs font-medium text-steel">Maiores devedores</p>
              <ul className="divide-y divide-rime rounded-xl ring-1 ring-rime">
                {d.delinquency.topDebtors.map((t) => (
                  <li key={`${t.customerId}-${t.name}`} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm">
                    <span className="min-w-0">
                      {t.customerId ? (
                        <Link href={`/admin/clientes/${t.customerId}?tab=financeiro`} className="block truncate text-silver hover:text-frost">
                          {t.name}
                        </Link>
                      ) : (
                        <span className="block truncate text-silver">{t.name}</span>
                      )}
                      <span className="text-xs text-steel">
                        {t.invoices === 1 ? "1 conta" : `${t.invoices} contas`}, {t.daysOverdue === 1 ? "1 dia" : `${t.daysOverdue} dias`} de atraso
                      </span>
                    </span>
                    <span className="readout shrink-0 text-silver">{formatBRL(t.amount)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="mt-5 text-sm text-steel">Nenhuma conta vencida sem pagamento no fim do mês.</p>
          )}
        </Panel>
      </div>

      {/* Recorrência e próximo mês */}
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Panel title="Receita recorrente" description="Contratos ativos no último dia do mês">
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Stat label="Por mês" value={formatBRL(d.recurring.mrr)} />
            <Stat label="Contratos ativos" value={String(d.recurring.activeContracts)} />
            <Stat
              label="Novos"
              value={String(d.recurring.newContracts)}
              hint={d.recurring.newContracts ? `+${formatBRL(d.recurring.newMrr)}` : undefined}
              hintClass="text-mint"
            />
            <Stat
              label="Encerrados"
              value={String(d.recurring.endedContracts)}
              hint={d.recurring.endedContracts ? `−${formatBRL(d.recurring.endedMrr)}` : undefined}
              hintClass="text-gauge-red"
            />
          </dl>
        </Panel>
        <Panel title={`Para ${monthOnly(d.outlook.period)}`} description={`Contas em aberto com vencimento no mês, como estavam em ${formatDateTime(report.generatedAt).slice(0, 10)}`}>
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            <Stat label="A receber" value={formatBRL(d.outlook.toReceive)} hint={d.outlook.toReceiveCount === 1 ? "1 conta" : `${d.outlook.toReceiveCount} contas`} />
            <Stat label="A pagar" value={formatBRL(d.outlook.toPay)} hint={d.outlook.toPayCount === 1 ? "1 conta" : `${d.outlook.toPayCount} contas`} />
            <Stat
              label="Diferença"
              value={formatBRL(d.outlook.toReceive - d.outlook.toPay)}
              valueClass={d.outlook.toReceive - d.outlook.toPay < 0 ? "text-gauge-red" : "text-silver"}
            />
          </dl>
        </Panel>
      </div>
    </>
  );
}

function Split({ tone, label, value, count, share }: { tone: "mint" | "brass" | "red"; label: string; value: number; count: number; share?: string }) {
  return (
    <div>
      <dt className="flex items-center gap-2 text-xs text-steel">
        <span className={cn("size-2 rounded-full", toneBg[tone])} aria-hidden />
        {label}
      </dt>
      <dd className="readout mt-0.5 text-sm font-medium text-silver">{formatBRL(value)}</dd>
      <p className="text-xs text-steel">
        {count === 1 ? "1 conta" : `${count} contas`}
        {share ? `, ${share}` : ""}
      </p>
    </div>
  );
}

function Stat({ label, value, hint, hintClass, valueClass }: { label: string; value: string; hint?: string; hintClass?: string; valueClass?: string }) {
  return (
    <div>
      <dt className="text-xs text-steel">{label}</dt>
      <dd className={cn("readout mt-0.5 whitespace-nowrap text-lg font-semibold text-silver", valueClass)}>{value}</dd>
      {hint && <p className={cn("readout text-xs text-steel", hintClass)}>{hint}</p>}
    </div>
  );
}
