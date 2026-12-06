import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, CircleCheck } from "lucide-react";
import { BarChart } from "@/components/charts/bar-chart";
import { BarList } from "@/components/charts/bar-list";
import { TrendChart } from "@/components/charts/trend-chart";
import { EmptyState } from "@/components/system/empty-state";
import { PageHeader } from "@/components/system/page-header";
import { Panel } from "@/components/system/panel";
import { ReadoutBand } from "@/components/system/readout-band";
import { todayISO } from "@/lib/dates";
import { formatBRL, formatCompetence, formatDate, formatPercent } from "@/lib/format";
import { param } from "@/lib/params";
import { cn } from "@/lib/utils";
import { Dre } from "./_components/dre";
import { SetupSheet } from "./_components/setup-sheet";
import { MonthFilter } from "./_components/url-filters";
import { isMonth, kindLabel } from "./_lib/constants";
import { allCategories, bankBalances, getOverview } from "./_lib/queries";
import { requireStaff } from "@/lib/auth/session";
import { overdueCustomers } from "@/server/collections";
import type { CollectionRow } from "@/server/collections";
import { listMonthlyReports } from "@/server/finance-report";
import { StageBadge } from "./cobranca/_components/stage-badge";
import { toneBg } from "@/components/system/tone-badge";

export const metadata: Metadata = { title: "Financeiro" };

const bandFit = "[&_.readout]:whitespace-nowrap max-md:[&_.readout]:text-xl max-md:[&>*]:px-4";
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

function queueText(r: CollectionRow) {
  const s = r.state;
  if (s.status === "promessa") return `prometeu pagar em ${formatDate(s.promisedDate)}`;
  if (s.status === "aguardando") return "aguardando retorno";
  if (s.reason === "promessa_quebrada") return "promessa não cumprida";
  return s.reason === "nunca" ? "ainda não cobrado" : "cobrar de novo";
}

export default async function FinanceOverviewPage({ searchParams }: PageProps<"/admin/financeiro">) {
  await requireStaff();
  const sp = await searchParams;
  const today = todayISO();
  const currentMonth = today.slice(0, 7);
  const rawMonth = param(sp, "mes");
  const month = isMonth(rawMonth) ? rawMonth : currentMonth;

  const [o, balances, categories, od, [report]] = await Promise.all([
    getOverview(month, today),
    bankBalances(),
    allCategories(),
    overdueCustomers(today),
    listMonthlyReports(1),
  ]);
  const monthName = capitalize(formatCompetence(month));
  const activeAccounts = balances.accounts.filter((a) => a.active).length;
  const p = o.position;
  const hasMonthData = o.month.received > 0 || o.month.paid > 0;

  return (
    <>
      <PageHeader
        title="Financeiro"
        description="Caixa, contas a receber e a pagar, e o resultado de cada mês."
        actions={
          <>
            <MonthFilter current={currentMonth} />
            <SetupSheet
              categories={categories.map((c) => ({ id: c.id, name: c.name, type: c.type, color: c.color, active: c.active }))}
              accounts={balances.accounts}
              unassigned={balances.unassigned}
            />
          </>
        }
      />

      <ReadoutBand
        className={bandFit}
        items={[
          {
            label: "Saldo atual",
            value: o.balance,
            format: "brl",
            tone: o.balance < 0 ? "red" : undefined,
            hint: activeAccounts === 1 ? "Em 1 conta" : `Somando ${activeAccounts} contas`,
          },
          {
            label: "A receber em 30 dias",
            value: p.toReceive30,
            format: "brl",
            hint: p.toReceive30Count ? plural(p.toReceive30Count, "conta", "contas") : "Nada previsto",
            href: "/admin/financeiro/receber",
          },
          {
            label: "A pagar em 30 dias",
            value: p.toPay30,
            format: "brl",
            hint: p.overduePayCount
              ? `Mais ${formatBRL(p.overduePay)} já vencidos`
              : p.toPay30Count
                ? plural(p.toPay30Count, "conta", "contas")
                : "Nada previsto",
            href: p.overduePayCount ? "/admin/financeiro/pagar?status=vencido" : "/admin/financeiro/pagar",
          },
          {
            label: "Inadimplência",
            value: p.overdue,
            format: "brl",
            tone: p.overdue > 0 ? "red" : "mint",
            hint: p.overdueCount ? plural(p.overdueCount, "conta vencida", "contas vencidas") : "Todos em dia",
            href: "/admin/financeiro/cobranca",
          },
        ]}
      />

      {/* Cobrança e último fechamento */}
      <section className="mt-6 grid gap-6 lg:grid-cols-12" aria-label="Cobrança e resumo mensal">
        <Panel
          title="Cobrança"
          description={
            od.totals.customers
              ? `${plural(od.totals.customers, "cliente", "clientes")} com conta vencida, ${formatBRL(od.totals.today)} com multa e juros`
              : "Clientes com mensalidade ou serviço vencido"
          }
          className="lg:col-span-7"
          actions={
            <Link href="/admin/financeiro/cobranca" className="inline-flex items-center gap-0.5 text-xs text-ice hover:text-frost">
              Abrir inadimplência
              <ChevronRight className="size-3.5" />
            </Link>
          }
        >
          {od.totals.customers === 0 ? (
            <p className="flex items-start gap-2 text-sm text-steel">
              <CircleCheck className="mt-0.5 size-4 shrink-0 text-mint" />
              Nenhum cliente em atraso. Quando uma conta vencer sem pagamento, o cliente entra na fila de cobrança no dia seguinte.
            </p>
          ) : (
            <div className="grid gap-5 sm:grid-cols-[1fr_11rem]">
              <ul className="-my-2.5 divide-y divide-rime">
                {od.rows.slice(0, 4).map((r) => (
                  <li key={r.customer.id} className="flex items-center justify-between gap-3 py-2.5">
                    <span className="min-w-0">
                      <Link
                        href={`/admin/clientes/${r.customer.id}?tab=financeiro`}
                        className="block truncate text-sm text-silver hover:text-frost"
                      >
                        {r.customer.tradeName || r.customer.name}
                      </Link>
                      <span className="text-xs text-steel">
                        {plural(r.debt.maxDaysOverdue, "dia", "dias")} de atraso, {queueText(r)}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-3">
                      <StageBadge stage={r.debt.stage} className="max-sm:hidden" />
                      <span className="readout text-sm text-silver">{formatBRL(r.debt.total)}</span>
                    </span>
                  </li>
                ))}
              </ul>
              <dl className="grid content-start gap-3 border-rime max-sm:grid-cols-3 sm:border-l sm:pl-5">
                <div>
                  <dt className="text-xs text-steel">Para cobrar agora</dt>
                  <dd className={cn("readout text-xl font-semibold", od.totals.toCharge ? "text-brass" : "text-silver")}>{od.totals.toCharge}</dd>
                </div>
                <div>
                  <dt className="text-xs text-steel">Aguardando retorno</dt>
                  <dd className="readout text-xl font-semibold text-silver">{od.totals.waiting}</dd>
                </div>
                <div>
                  <dt className="text-xs text-steel">Com promessa</dt>
                  <dd className="readout text-xl font-semibold text-silver">{od.totals.promised}</dd>
                </div>
              </dl>
            </div>
          )}
        </Panel>

        <Panel
          title="Resumo mensal"
          description={report ? `Fechamento de ${formatCompetence(report.period)}` : "Fechamento do mês anterior"}
          className="lg:col-span-5"
          actions={
            <Link href="/admin/financeiro/resumos" className="inline-flex items-center gap-0.5 text-xs text-ice hover:text-frost">
              Ver resumos
              <ChevronRight className="size-3.5" />
            </Link>
          }
        >
          {report ? (
            <Link href={`/admin/financeiro/resumos/${report.period}`} className="group block">
              <dl className="grid grid-cols-3 gap-3">
                <div>
                  <dt className="text-xs text-steel">Recebido</dt>
                  <dd className="readout whitespace-nowrap text-base font-semibold text-silver">{formatBRL(report.data.cash.received)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-steel">Pago</dt>
                  <dd className="readout whitespace-nowrap text-base font-semibold text-silver">{formatBRL(report.data.cash.paid)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-steel">Resultado</dt>
                  <dd
                    className={cn(
                      "readout whitespace-nowrap text-base font-semibold",
                      report.data.cash.result < 0 ? "text-gauge-red" : "text-mint",
                    )}
                  >
                    {formatBRL(report.data.cash.result)}
                  </dd>
                </div>
              </dl>
              <ul className="mt-4 space-y-1.5">
                {report.data.highlights.slice(1, 4).map((h) => (
                  <li key={h.text} className="flex gap-2.5 text-sm text-silver/90 group-hover:text-silver">
                    <span className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", toneBg[h.tone])} aria-hidden />
                    {h.text}
                  </li>
                ))}
              </ul>
            </Link>
          ) : (
            <p className="text-sm text-steel">
              O sistema fecha o mês anterior todo dia {od.settings.monthlyReportDay}, com caixa, resultado, inadimplência e receita
              recorrente.{" "}
              <Link href="/admin/financeiro/resumos" className="text-ice hover:text-frost">
                Gerar agora
              </Link>
            </p>
          )}
        </Panel>
      </section>

      {/* Mês selecionado */}
      <section className="mt-10" aria-labelledby="mes-titulo">
        <div className="mb-4 flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
          <h2 id="mes-titulo" className="font-display text-silver-brushed text-xl font-semibold tracking-[0.02em]">
            {monthName}
          </h2>
          <p className="text-sm text-steel">Regime de caixa: o que entrou e saiu de fato no mês.</p>
        </div>

        <ReadoutBand
          className={bandFit}
          items={[
            { label: "Recebido no mês", value: o.month.received, format: "brl", href: `/admin/financeiro/receber?status=pago&mes=${month}` },
            { label: "Pago no mês", value: o.month.paid, format: "brl", href: `/admin/financeiro/pagar?status=pago&mes=${month}` },
            {
              label: "Resultado do mês",
              value: o.month.result,
              format: "brl",
              tone: o.month.result < 0 ? "red" : o.month.result > 0 ? "mint" : undefined,
              hint:
                o.month.received > 0 && o.month.result >= -o.month.received
                  ? `Margem de ${formatPercent(o.month.result / o.month.received)}`
                  : o.month.result < 0
                    ? "Despesas maiores que as receitas"
                    : undefined,
            },
          ]}
        />

        <div className="mt-6 grid gap-6 lg:grid-cols-12">
          <Panel
            title="DRE simplificado"
            description={`Receitas e despesas pagas em ${formatCompetence(month)}`}
            flush
            className="lg:col-span-7"
          >
            {hasMonthData ? (
              <Dre revenue={o.revenueByCategory} expense={o.expenseByCategory} received={o.month.received} paid={o.month.paid} />
            ) : (
              <EmptyState
                title="Nenhum pagamento neste mês"
                description="Quando você confirmar recebimentos e pagamentos, o resultado aparece aqui."
                action={
                  <Link href="/admin/financeiro/receber" className="text-sm text-ice hover:text-frost">
                    Ver contas a receber
                  </Link>
                }
              />
            )}
          </Panel>

          <div className="grid gap-6 lg:col-span-5">
            <Panel title="Receitas por tipo" description="Mensalidades e serviços recebidos no mês">
              {o.revenueByKind.length ? (
                <BarList
                  format="brl"
                  items={o.revenueByKind.map((k) => ({
                    label: kindLabel[k.kind] ?? k.kind,
                    value: k.total,
                    hint: o.month.received > 0 ? formatPercent(k.total / o.month.received) : undefined,
                  }))}
                />
              ) : (
                <p className="text-sm text-steel">Nenhum recebimento no mês.</p>
              )}
            </Panel>
            <Panel title="Despesas por categoria" description="Pagamentos do mês">
              {o.expenseByCategory.length ? (
                <BarList
                  format="brl"
                  items={o.expenseByCategory.map((c) => ({
                    label: c.name,
                    value: c.total,
                    hint: o.month.paid > 0 ? formatPercent(c.total / o.month.paid) : undefined,
                  }))}
                />
              ) : (
                <p className="text-sm text-steel">Nenhum pagamento no mês.</p>
              )}
            </Panel>
          </div>
        </div>
      </section>

      {/* Histórico */}
      <section className="mt-10 grid gap-6 lg:grid-cols-3" aria-label="Histórico">
        <Panel
          title="Fluxo de caixa realizado"
          description="Entradas e saídas pagas nos últimos 6 meses"
          className="lg:col-span-2"
        >
          <BarChart
            data={o.cashFlow}
            xKey="mes"
            format="brl"
            height={260}
            series={[
              { key: "entradas", label: "Entradas" },
              { key: "saidas", label: "Saídas" },
            ]}
          />
        </Panel>
        <Panel title="Saldo acumulado" description="Saldo de todas as contas no fim de cada mês">
          <TrendChart data={o.balanceTrend} xKey="mes" format="brl" height={284} series={[{ key: "saldo", label: "Saldo" }]} />
        </Panel>
      </section>

      {/* Previsão */}
      <section className="mt-6">
        <Panel title="Previsto para os próximos 30 dias" description="Contas em aberto pelo vencimento, por semana (segunda a domingo)">
          <div className="grid gap-6 lg:grid-cols-[1fr_16rem]">
            <BarChart
              data={o.forecast}
              xKey="semana"
              format="brl"
              height={240}
              series={[
                { key: "entradas", label: "Entradas previstas" },
                { key: "saidas", label: "Saídas previstas" },
              ]}
            />
            <dl className="grid content-start gap-4 border-rime lg:border-l lg:pl-6">
              <div>
                <dt className="text-xs text-steel">Entradas previstas</dt>
                <dd className="readout mt-0.5 text-lg font-semibold text-silver">{formatBRL(o.forecastTotals.entradas)}</dd>
              </div>
              <div>
                <dt className="text-xs text-steel">Saídas previstas</dt>
                <dd className="readout mt-0.5 text-lg font-semibold text-silver">{formatBRL(o.forecastTotals.saidas)}</dd>
              </div>
              <div className="border-t border-rime pt-4">
                <dt className="text-xs text-steel">Saldo projetado em {formatDate(o.forecastTotals.until)}</dt>
                <dd
                  className={cn(
                    "readout mt-0.5 text-2xl font-semibold",
                    o.forecastTotals.projected < 0 ? "text-gauge-red" : "text-silver",
                  )}
                >
                  {formatBRL(o.forecastTotals.projected)}
                </dd>
                <p className="mt-1 text-xs text-steel">Saldo atual mais entradas, menos saídas. Não conta valores já vencidos.</p>
              </div>
            </dl>
          </div>
        </Panel>
      </section>
    </>
  );
}
