import type { Metadata } from "next";
import Link from "next/link";
import { MessageSquareText } from "lucide-react";
import { BarList } from "@/components/charts/bar-list";
import { EmptyState } from "@/components/system/empty-state";
import { FilterTabs, SearchInput } from "@/components/system/list-controls";
import { PageHeader } from "@/components/system/page-header";
import { Panel } from "@/components/system/panel";
import { ReadoutBand } from "@/components/system/readout-band";
import { toneBg, toneOnTint } from "@/components/system/tone-badge";
import { Button } from "@/components/ui/button";
import { requireStaff } from "@/lib/auth/session";
import { appUrl } from "@/lib/app-url";
import { diffDays, todayISO } from "@/lib/dates";
import { formatBRL, formatCustomerCode, formatDate, formatPhone, initials } from "@/lib/format";
import { param } from "@/lib/params";
import { cn } from "@/lib/utils";
import { COLLECTION_STAGES, STAGE_INFO, type QueueState } from "@/server/core/collections";
import { collectionMonthStats, collectionTemplates, overdueCustomers, type CollectionRow } from "@/server/collections";
import { CollectionActions, CollectionProvider } from "./_components/collection-actions";
import { StageBadge } from "./_components/stage-badge";
import type { CollectionConfig } from "./_lib/types";

export const metadata: Metadata = { title: "Inadimplência" };

const TABS = ["", "aguardando", "promessa", "todos"] as const;
type Tab = (typeof TABS)[number];
const bandFit = "[&_.readout]:whitespace-nowrap max-md:[&_.readout]:text-xl max-md:[&>*]:px-4";
const days = (n: number) => (n === 1 ? "1 dia" : `${n} dias`);

function relativeDay(d: string, today: string) {
  const n = diffDays(d, today);
  if (n === 0) return "hoje";
  if (n === 1) return "ontem";
  return `há ${n} dias`;
}

export default async function CollectionPage({ searchParams }: PageProps<"/admin/financeiro/cobranca">) {
  await requireStaff();
  const sp = await searchParams;
  const today = todayISO();
  const rawTab = param(sp, "fila") ?? "";
  const tab: Tab = (TABS as readonly string[]).includes(rawTab) ? (rawTab as Tab) : "";
  const q = param(sp, "q")?.trim().toLowerCase().slice(0, 80);

  const [{ rows, totals, aging, settings }, month] = await Promise.all([overdueCustomers(today), collectionMonthStats(today)]);

  const config: CollectionConfig = {
    today,
    companyName: settings.companyName,
    rules: { finePercent: settings.lateFinePercent, interestMonthlyPercent: settings.lateInterestMonthlyPercent },
    templates: collectionTemplates(settings),
    pix: settings.pixKey
      ? {
          key: settings.pixKey,
          merchantName: settings.pixMerchantName || settings.companyName,
          merchantCity: settings.pixMerchantCity || settings.city || "Sao Paulo",
        }
      : null,
    portalUrl: appUrl("/portal/mensalidades") || null,
  };

  const inTab = (r: CollectionRow) =>
    tab === "todos" ? true : tab === "" ? r.state.status === "cobrar" : r.state.status === tab;
  const matches = (r: CollectionRow) =>
    !q || r.customer.name.toLowerCase().includes(q) || (r.customer.tradeName ?? "").toLowerCase().includes(q);
  const visible = rows.filter((r) => inTab(r) && matches(r));
  const byStage = Object.fromEntries(COLLECTION_STAGES.map((st) => [st, rows.filter((r) => r.debt.stage === st)]));

  return (
    <>
      <PageHeader
        title="Inadimplência"
        description="Quem está com pagamento atrasado, quanto deve hoje com multa e juros, e a mensagem pronta para cobrar pelo WhatsApp."
        actions={
          <Button asChild variant="outline">
            <Link href="/admin/configuracoes#mensagens">
              <MessageSquareText />
              Mensagens de cobrança
            </Link>
          </Button>
        }
      />

      <ReadoutBand
        className={bandFit}
        items={[
          {
            label: "Em atraso hoje",
            value: totals.today,
            format: "brl",
            tone: totals.today > 0 ? "red" : "mint",
            hint: totals.today > 0 ? `${formatBRL(totals.original)} sem encargos` : "Todos em dia",
            href: "/admin/financeiro/receber?status=vencido",
          },
          {
            label: "Clientes em atraso",
            value: totals.customers,
            hint: totals.invoices === 1 ? "1 conta vencida" : `${totals.invoices} contas vencidas`,
          },
          {
            label: "Para cobrar agora",
            value: totals.toCharge,
            tone: totals.toCharge > 0 ? "brass" : undefined,
            hint: totals.brokenPromises
              ? totals.brokenPromises === 1
                ? "1 promessa não cumprida"
                : `${totals.brokenPromises} promessas não cumpridas`
              : totals.waiting + totals.promised > 0
                ? `${totals.waiting + totals.promised} aguardando retorno`
                : "Ninguém esperando retorno",
          },
          {
            label: "Inadimplência do mês",
            value: month.rate ?? 0,
            format: "percent",
            tone: month.rate == null ? undefined : month.rate >= 0.1 ? "red" : month.rate >= 0.05 ? "brass" : "mint",
            hint: month.rate == null ? "Nada venceu no mês ainda" : `${formatBRL(month.overdue)} de ${formatBRL(month.billed)} vencidos`,
          },
          {
            label: "Recuperado no mês",
            value: month.recovered,
            format: "brl",
            tone: month.recovered > 0 ? "mint" : undefined,
            hint:
              month.recoveredCount === 0
                ? "Nenhuma conta atrasada paga ainda"
                : month.recoveredCount === 1
                  ? "1 conta paga com atraso"
                  : `${month.recoveredCount} contas pagas com atraso`,
            href: `/admin/financeiro/receber?status=pago&mes=${today.slice(0, 7)}`,
          },
        ]}
      />

      <div className="mt-8 grid gap-6 lg:grid-cols-12">
        <div className="min-w-0 space-y-4 lg:col-span-8">
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <FilterTabs
              param="fila"
              options={[
                { value: "", label: "Cobrar agora", count: totals.toCharge },
                { value: "aguardando", label: "Aguardando retorno", count: totals.waiting },
                { value: "promessa", label: "Com promessa", count: totals.promised },
                { value: "todos", label: "Todos", count: totals.customers },
              ]}
            />
            {rows.length > 6 && <SearchInput placeholder="Buscar cliente" className="sm:w-56" />}
          </div>

          <CollectionProvider config={config}>
            <Panel flush>
              {visible.length === 0 ? (
                <QueueEmpty tab={tab} hasAny={rows.length > 0} searched={Boolean(q)} />
              ) : (
                <ul className="divide-y divide-rime">
                  {visible.map((r) => (
                    <QueueItem key={r.customer.id} row={r} today={today} />
                  ))}
                </ul>
              )}
            </Panel>
          </CollectionProvider>
        </div>

        <aside className="grid content-start gap-6 lg:col-span-4">
          <Panel title="Por tempo de atraso" description="Valor original das contas vencidas">
            {totals.invoices ? (
              <BarList
                format="brl"
                items={aging.map((b) => ({
                  label: b.label,
                  value: b.amount,
                  hint: b.count ? (b.count === 1 ? "1 conta" : `${b.count} contas`) : undefined,
                }))}
              />
            ) : (
              <p className="text-sm text-steel">Nenhuma conta vencida.</p>
            )}
          </Panel>

          <Panel
            title="Régua de cobrança"
            description="O tom da mensagem acompanha o atraso da conta mais antiga"
            actions={
              <Link href="/admin/configuracoes#mensagens" className="text-xs text-ice hover:text-frost">
                Editar mensagens
              </Link>
            }
            flush
          >
            <ol className="divide-y divide-rime">
              {COLLECTION_STAGES.map((st) => {
                const info = STAGE_INFO[st];
                const list = byStage[st] ?? [];
                return (
                  <li key={st} className="flex items-start gap-3 px-5 py-3.5">
                    <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", toneBg[info.tone])} aria-hidden />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-silver">{info.label}</p>
                      <p className="text-xs text-steel">{info.range}</p>
                    </div>
                    <div className="text-right">
                      <p className="readout text-sm text-silver">{list.length === 1 ? "1 cliente" : `${list.length} clientes`}</p>
                      {list.length > 0 && <p className="readout text-xs text-steel">{formatBRL(list.reduce((t, r) => t + r.debt.total, 0))}</p>}
                    </div>
                  </li>
                );
              })}
            </ol>
            <p className="border-t border-rime px-5 py-3.5 text-xs text-steel">
              Todo dia às 6h a rotina avisa você das contas que venceram na véspera e lembra o cliente no portal. Depois de cobrar, o cliente
              espera {days(settings.collectionCooldownDays)} antes de voltar para Cobrar agora.
            </p>
          </Panel>
        </aside>
      </div>
    </>
  );
}

function QueueItem({ row, today }: { row: CollectionRow; today: string }) {
  const { customer, debt } = row;
  const phone = customer.whatsapp || customer.phone;
  return (
    <li className="grid gap-4 px-4 py-4 sm:px-5 md:grid-cols-[minmax(0,1fr)_auto] md:items-start">
      <div className="flex min-w-0 gap-3">
        <span
          aria-hidden
          className="grid size-10 shrink-0 place-items-center rounded-full bg-ice/8 text-sm font-medium text-frost ring-1 ring-rime"
        >
          {initials(customer.tradeName || customer.name)}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <Link href={`/admin/clientes/${customer.id}?tab=financeiro`} className="min-w-0 truncate text-sm font-medium text-silver hover:text-frost">
              {customer.tradeName || customer.name}
            </Link>
            <span className="readout text-base font-semibold text-silver md:hidden">{formatBRL(debt.total)}</span>
          </div>
          <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-steel">
            <span className="tabular-nums">{formatCustomerCode(customer.code)}</span>
            {phone ? <span className="tabular-nums">{formatPhone(phone)}</span> : <span className={toneOnTint.brass}>Sem telefone</span>}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <StageBadge stage={debt.stage} />
            <span className="text-xs text-steel">
              {debt.invoices.length === 1 ? "1 conta" : `${debt.invoices.length} contas`}, a mais antiga de {formatDate(debt.oldestDueDate)} (
              <span className="text-gauge-red light:text-[color-mix(in_srgb,var(--gauge-red)_85%,var(--silver))]">{days(debt.maxDaysOverdue)}</span>)
            </span>
          </div>
          <StateLine state={row.state} today={today} messages={row.messagesSent} />
          {row.lastNote && (
            <p className="mt-1 line-clamp-1 text-xs text-steel" title={row.lastNote}>
              Última anotação: {row.lastNote}
            </p>
          )}
          {row.inReview > 0 && (
            <p className={cn("mt-1 text-xs", toneOnTint.brass)}>
              {row.inReview === 1 ? "1 comprovante em conferência" : `${row.inReview} comprovantes em conferência`}
            </p>
          )}
        </div>
      </div>
      <div className="flex flex-col gap-3 md:items-end">
        <div className="hidden text-right md:block">
          <p className="readout text-lg font-semibold text-silver">{formatBRL(debt.total)}</p>
          {debt.fees > 0 && <p className="readout text-xs text-steel">{formatBRL(debt.original)} + encargos</p>}
        </div>
        <CollectionActions row={row} className="md:justify-end" />
      </div>
    </li>
  );
}

function StateLine({ state, today, messages }: { state: QueueState; today: string; messages: number }) {
  const sent = messages > 1 ? ` (${messages} mensagens nesta dívida)` : "";
  if (state.status === "promessa") {
    return (
      <p className={cn("mt-1.5 text-xs", toneOnTint.violet)}>
        Prometeu pagar em {formatDate(state.promisedDate)}
        {state.promisedDate === today ? ", hoje" : ""}
      </p>
    );
  }
  if (state.status === "aguardando") {
    return (
      <p className="mt-1.5 text-xs text-steel">
        Cobrado {relativeDay(state.lastContactOn, today)} pelo WhatsApp{sent}. Volta para a fila em {formatDate(state.until)}.
      </p>
    );
  }
  if (state.reason === "promessa_quebrada") {
    return (
      <p className="mt-1.5 text-xs font-medium text-gauge-red light:text-[color-mix(in_srgb,var(--gauge-red)_85%,var(--silver))]">
        Promessa de pagamento para {formatDate(state.brokenPromise)} não cumprida
      </p>
    );
  }
  if (state.reason === "prazo" && state.lastContactOn) {
    return (
      <p className={cn("mt-1.5 text-xs", toneOnTint.brass)}>
        Última cobrança {relativeDay(state.lastContactOn, today)}, sem pagamento{sent}
      </p>
    );
  }
  return <p className="mt-1.5 text-xs text-steel">Ainda não cobrado nesta dívida</p>;
}

function QueueEmpty({ tab, hasAny, searched }: { tab: Tab; hasAny: boolean; searched: boolean }) {
  if (!hasAny)
    return (
      <EmptyState
        title="Nenhum cliente em atraso"
        description="Todas as contas vencidas foram pagas. Quando uma conta vencer sem pagamento, o cliente aparece aqui com a mensagem de cobrança pronta."
      />
    );
  if (searched) return <EmptyState title="Nenhum cliente com esse nome nesta aba" description="Confira a busca ou veja a aba Todos." />;
  const copy: Record<Tab, { title: string; description: string }> = {
    "": {
      title: "Ninguém para cobrar agora",
      description: "Os clientes em atraso já foram cobrados há pouco ou prometeram pagar. Eles voltam para cá se o prazo passar sem pagamento.",
    },
    aguardando: { title: "Ninguém aguardando retorno", description: "Quem receber uma cobrança pelo WhatsApp fica aqui durante o prazo de espera." },
    promessa: { title: "Nenhuma promessa em aberto", description: "Registre a data quando o cliente prometer pagar: ele sai da fila até lá." },
    todos: { title: "Nenhum cliente em atraso", description: "Todas as contas vencidas foram pagas." },
  };
  return <EmptyState title={copy[tab].title} description={copy[tab].description} />;
}
