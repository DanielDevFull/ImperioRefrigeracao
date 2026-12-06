import type { Metadata } from "next";
import { desc, inArray } from "drizzle-orm";
import { db } from "@/db";
import { jobRuns, user } from "@/db/schema";
import { PageHeader } from "@/components/system/page-header";
import { Panel } from "@/components/system/panel";
import { ToneBadge } from "@/components/system/tone-badge";
import { requireStaff } from "@/lib/auth/session";
import { appUrl } from "@/lib/app-url";
import { formatCompetence, formatDateTime, formatRelative } from "@/lib/format";
import { getSettings } from "@/server/settings";
import { RunNowButton } from "./_components/run-now-button";
import { SectionNav } from "./_components/section-nav";
import {
  AutomationForm,
  BillingForm,
  CollectionMessagesForm,
  CommissionForm,
  CompanyForm,
  MonthlyReportForm,
  PixForm,
  PmocResponsibleForm,
  QuoteSettingsForm,
} from "./_components/settings-forms";

export const metadata: Metadata = { title: "Configurações" };

const SECTIONS = [
  { id: "empresa", label: "Empresa" },
  { id: "pix", label: "Recebimento por Pix" },
  { id: "cobranca", label: "Cobrança" },
  { id: "mensagens", label: "Mensagens de cobrança" },
  { id: "resumo", label: "Resumo mensal" },
  { id: "automacao", label: "Geração automática de OMs" },
  { id: "comissoes", label: "Comissões" },
  { id: "pmoc", label: "Responsável técnico do PMOC" },
  { id: "orcamentos", label: "Orçamentos" },
  { id: "rotina", label: "Rotina automática" },
];

type RunSummary = {
  mensalidades?: number;
  oms?: number;
  equipamentosVerificados?: number;
  bloqueadosPorInadimplencia?: number;
  omsSemTecnico?: number;
  solicitacoesCompra?: number;
  contasVencidas?: number;
  resumoMensal?: string | null;
  erros?: { contractEquipmentId?: string; message?: string }[];
};

function parseSummary(raw: string | null): { data: RunSummary | null; text: string | null } {
  if (!raw) return { data: null, text: null };
  try {
    const data = JSON.parse(raw) as RunSummary;
    return typeof data === "object" && data ? { data, text: null } : { data: null, text: raw };
  } catch {
    return { data: null, text: raw };
  }
}

function originLabel(triggeredBy: string | null, names: Map<string, string>) {
  if (!triggeredBy) return "—";
  if (triggeredBy === "cron") return "Automática, às 6h";
  if (triggeredBy === "seed") return "Carga inicial";
  if (triggeredBy.startsWith("manual:")) {
    const email = triggeredBy.slice(7);
    return `Manual, por ${names.get(email) ?? email}`;
  }
  return triggeredBy;
}

function duration(start: Date, end: Date | null) {
  if (!end) return null;
  const ms = end.getTime() - start.getTime();
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s`;
}

function plural(n: number, one: string, many: string) {
  return `${n.toLocaleString("pt-BR")} ${n === 1 ? one : many}`;
}

export default async function SettingsPage() {
  await requireStaff();
  const [s, runs] = await Promise.all([
    getSettings(),
    db.select().from(jobRuns).orderBy(desc(jobRuns.startedAt)).limit(10),
  ]);
  const emails = [...new Set(runs.map((r) => r.triggeredBy).filter((t): t is string => !!t?.startsWith("manual:")).map((t) => t.slice(7)))];
  const people = emails.length
    ? await db.select({ email: user.email, name: user.name }).from(user).where(inArray(user.email, emails))
    : [];
  const names = new Map(people.map((p) => [p.email, p.name]));

  return (
    <>
      <PageHeader
        title="Configurações"
        description="Dados da empresa, recebimento e as regras que o sistema segue sozinho todos os dias. Cada seção é salva separadamente."
      />

      <div className="grid gap-6 lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-10">
        <SectionNav sections={SECTIONS} />

        <div className="min-w-0 space-y-6">
          <section id="empresa" className="scroll-mt-24">
            <Panel title="Empresa" description="Identificação usada nos documentos e no contato com os clientes." flush>
              <CompanyForm
                initial={{
                  companyName: s.companyName,
                  document: s.document,
                  phone: s.phone,
                  whatsapp: s.whatsapp,
                  email: s.email,
                  address: s.address,
                  city: s.city,
                  state: s.state,
                }}
              />
            </Panel>
          </section>

          <section id="pix" className="scroll-mt-24">
            <Panel title="Recebimento por Pix" description="Chave usada no QR Code e no Pix copia e cola das mensalidades." flush>
              <PixForm initial={{ pixKey: s.pixKey, pixMerchantName: s.pixMerchantName, pixMerchantCity: s.pixMerchantCity }} />
            </Panel>
          </section>

          <section id="cobranca" className="scroll-mt-24">
            <Panel title="Cobrança" description="Encargos de atraso e prazos das mensalidades e dos serviços avulsos." flush>
              <BillingForm
                initial={{
                  lateFinePercent: s.lateFinePercent,
                  lateInterestMonthlyPercent: s.lateInterestMonthlyPercent,
                  invoiceLeadDays: s.invoiceLeadDays,
                  serviceDueDays: s.serviceDueDays,
                }}
              />
            </Panel>
          </section>

          <section id="mensagens" className="scroll-mt-24">
            <Panel
              title="Mensagens de cobrança"
              description="Os textos que o sistema prepara para enviar pelo WhatsApp a quem está com conta vencida. O tom muda com o tempo de atraso."
              flush
            >
              <CollectionMessagesForm
                initial={{
                  templates: {
                    lembrete: s.collectionTemplateReminder,
                    cobranca: s.collectionTemplateNotice,
                    aviso_final: s.collectionTemplateFinal,
                  },
                  cooldownDays: s.collectionCooldownDays,
                }}
                companyName={s.companyName}
                rules={{ finePercent: s.lateFinePercent, interestMonthlyPercent: s.lateInterestMonthlyPercent }}
                hasPix={Boolean(s.pixKey && s.pixMerchantName && s.pixMerchantCity)}
                portalUrl={appUrl("/portal") || null}
              />
            </Panel>
          </section>

          <section id="resumo" className="scroll-mt-24">
            <Panel title="Resumo mensal" description="O fechamento financeiro do mês anterior, salvo para consulta e comparação." flush>
              <MonthlyReportForm initial={{ monthlyReportDay: s.monthlyReportDay }} />
            </Panel>
          </section>

          <section id="automacao" className="scroll-mt-24">
            <Panel title="Geração automática de OMs" description="Como a rotina diária transforma os planos de manutenção em OMs na agenda." flush>
              <AutomationForm
                initial={{
                  workOrderHorizonDays: s.workOrderHorizonDays,
                  worksSaturday: s.worksSaturday,
                  blockOverdueDays: s.blockOverdueDays,
                }}
              />
            </Panel>
          </section>

          <section id="comissoes" className="scroll-mt-24">
            <Panel title="Comissões" description="Quando a comissão do técnico fica disponível para pagamento." flush>
              <CommissionForm initial={{ commissionTrigger: s.commissionTrigger }} />
            </Panel>
          </section>

          <section id="pmoc" className="scroll-mt-24">
            <Panel
              title="Responsável técnico do PMOC"
              description="Engenheiro ou técnico habilitado que assina os planos (Lei 13.589/2018)."
              flush
            >
              <PmocResponsibleForm
                initial={{
                  pmocResponsibleName: s.pmocResponsibleName,
                  pmocResponsibleRegistry: s.pmocResponsibleRegistry,
                  pmocResponsibleArt: s.pmocResponsibleArt,
                }}
              />
            </Panel>
          </section>

          <section id="orcamentos" className="scroll-mt-24">
            <Panel title="Orçamentos" description="Validade e condições sugeridas em cada novo orçamento." flush>
              <QuoteSettingsForm initial={{ quoteValidityDays: s.quoteValidityDays, quoteTerms: s.quoteTerms }} />
            </Panel>
          </section>

          <section id="rotina" className="scroll-mt-24">
            <Panel
              title="Rotina automática"
              description={
                `Roda todos os dias às 6h: gera mensalidades, OMs preventivas e pedidos de reposição, avisa as contas que venceram sem pagamento e, no dia ${s.monthlyReportDay}, fecha o resumo do mês anterior.` +
                (s.lastDailyRunAt ? ` Última execução ${formatRelative(s.lastDailyRunAt)}.` : "")
              }
              actions={<RunNowButton />}
              flush
            >
              {runs.length === 0 ? (
                <p className="px-5 py-8 text-center text-sm text-steel">
                  A rotina ainda não rodou. Use Rodar agora para gerar as primeiras OMs e mensalidades.
                </p>
              ) : (
                <ol className="divide-y divide-rime">
                  {runs.map((r) => {
                    const { data, text } = parseSummary(r.summary);
                    const running = !r.finishedAt;
                    const errors = data?.erros ?? [];
                    return (
                      <li key={r.id} className="grid gap-2 px-5 py-3.5 sm:grid-cols-[13rem_1fr_auto] sm:items-start sm:gap-6">
                        <div>
                          <p className="readout text-sm text-silver">{formatDateTime(r.startedAt)}</p>
                          <p className="text-xs text-steel">{originLabel(r.triggeredBy, names)}</p>
                          {duration(r.startedAt, r.finishedAt) && (
                            <p className="readout text-xs text-steel/80 light:text-steel">Levou {duration(r.startedAt, r.finishedAt)}</p>
                          )}
                        </div>
                        <div className="min-w-0 text-sm text-steel">
                          {data && !data.mensalidades && !data.oms && !data.solicitacoesCompra && !data.contasVencidas && !data.resumoMensal && !(data.erros ?? []).length ? (
                            <p>
                              Nada novo para gerar. {plural(data.equipamentosVerificados ?? 0, "equipamento verificado", "equipamentos verificados")}, tudo
                              em dia.
                            </p>
                          ) : data ? (
                            <>
                              <p>
                                <span className="text-silver">{plural(data.mensalidades ?? 0, "mensalidade", "mensalidades")}</span>,{" "}
                                <span className="text-silver">{plural(data.oms ?? 0, "OM", "OMs")}</span> e{" "}
                                <span className="text-silver">
                                  {plural(data.solicitacoesCompra ?? 0, "solicitação de compra", "solicitações de compra")}
                                </span>
                              </p>
                              {((data.contasVencidas ?? 0) > 0 || data.resumoMensal) && (
                                <p className="mt-0.5 text-xs">
                                  {(data.contasVencidas ?? 0) > 0 && (
                                    <>
                                      {plural(
                                        data.contasVencidas ?? 0,
                                        "conta venceu sem pagamento e entrou",
                                        "contas venceram sem pagamento e entraram",
                                      )}{" "}
                                      na cobrança.{" "}
                                    </>
                                  )}
                                  {data.resumoMensal && <>Resumo de {formatCompetence(data.resumoMensal)} fechado.</>}
                                </p>
                              )}
                              {((data.bloqueadosPorInadimplencia ?? 0) > 0 || (data.omsSemTecnico ?? 0) > 0) && (
                                <p className="mt-0.5 text-xs">
                                  {(data.omsSemTecnico ?? 0) > 0 && <>{plural(data.omsSemTecnico ?? 0, "OM ficou", "OMs ficaram")} sem técnico. </>}
                                  {(data.bloqueadosPorInadimplencia ?? 0) > 0 && (
                                    <>{plural(data.bloqueadosPorInadimplencia ?? 0, "equipamento ficou", "equipamentos ficaram")} sem OM por inadimplência.</>
                                  )}
                                </p>
                              )}
                              {errors.length > 0 && (
                                <details className="mt-1 text-xs">
                                  <summary className="cursor-pointer text-gauge-red">{plural(errors.length, "erro", "erros")} ao gerar OMs</summary>
                                  <ul className="mt-1 list-disc space-y-0.5 pl-4 text-steel">
                                    {errors.slice(0, 8).map((e, i) => (
                                      <li key={i}>{e.message ?? "Erro sem descrição"}</li>
                                    ))}
                                  </ul>
                                </details>
                              )}
                            </>
                          ) : running ? (
                            <p>Em andamento…</p>
                          ) : (
                            <p className="text-gauge-red">{text ?? "Sem resumo"}</p>
                          )}
                        </div>
                        <div className="sm:text-right">
                          {running ? (
                            <ToneBadge tone="ice" live>
                              Rodando
                            </ToneBadge>
                          ) : r.ok ? (
                            <ToneBadge tone="mint">Concluída</ToneBadge>
                          ) : (
                            <ToneBadge tone="red">Com falha</ToneBadge>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </Panel>
          </section>
        </div>
      </div>
    </>
  );
}
