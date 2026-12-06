/**
 * Régua de cobrança (regras puras): estágio pelo atraso, fila de quem cobrar hoje,
 * faixas de atraso e a mensagem pronta para o WhatsApp.
 */
import { addDays, diffDays, toISODate, type ISODate } from "@/lib/dates";
import { formatBRL, formatDate } from "@/lib/format";
import type { Tone } from "@/lib/labels";
import { lateCharges, round2 } from "./billing";

/* ------------------------------------------------------------------ */
/* Estágios da régua                                                   */
/* ------------------------------------------------------------------ */

export type CollectionStage = "lembrete" | "cobranca" | "aviso_final";

export const COLLECTION_STAGES: CollectionStage[] = ["lembrete", "cobranca", "aviso_final"];

export const STAGE_INFO: Record<CollectionStage, { label: string; tone: Tone; range: string; description: string }> = {
  lembrete: {
    label: "Lembrete",
    tone: "frost",
    range: "1 a 7 dias de atraso",
    description: "Tom leve: pode ter sido esquecimento.",
  },
  cobranca: {
    label: "Cobrança",
    tone: "brass",
    range: "8 a 30 dias de atraso",
    description: "Pede a regularização e oferece combinar uma data.",
  },
  aviso_final: {
    label: "Aviso final",
    tone: "red",
    range: "Mais de 30 dias de atraso",
    description: "Formal, com o total atualizado e pedido de contato.",
  },
};

/** Estágio sugerido pelos dias de atraso da conta mais antiga. */
export function collectionStage(daysOverdue: number): CollectionStage {
  if (daysOverdue > 30) return "aviso_final";
  if (daysOverdue > 7) return "cobranca";
  return "lembrete";
}

export const isCollectionStage = (v: unknown): v is CollectionStage =>
  typeof v === "string" && (COLLECTION_STAGES as string[]).includes(v);

/* ------------------------------------------------------------------ */
/* Faixas de atraso                                                    */
/* ------------------------------------------------------------------ */

export const AGING_BUCKETS = [
  { key: "ate7", label: "1 a 7 dias", max: 7 },
  { key: "ate30", label: "8 a 30 dias", max: 30 },
  { key: "ate60", label: "31 a 60 dias", max: 60 },
  { key: "ate90", label: "61 a 90 dias", max: 90 },
  { key: "mais90", label: "Mais de 90 dias", max: Number.POSITIVE_INFINITY },
] as const;

export type AgingKey = (typeof AGING_BUCKETS)[number]["key"];

export function agingBucket(daysOverdue: number): AgingKey {
  return (AGING_BUCKETS.find((b) => daysOverdue <= b.max) ?? AGING_BUCKETS[AGING_BUCKETS.length - 1]).key;
}

/** Soma por faixa de atraso (todas as faixas, mesmo vazias, na ordem). */
export function agingOf(items: { daysOverdue: number; amount: number }[]) {
  const out = AGING_BUCKETS.map((b) => ({ key: b.key as AgingKey, label: b.label, amount: 0, count: 0 }));
  for (const it of items) {
    if (it.daysOverdue <= 0) continue;
    const row = out.find((r) => r.key === agingBucket(it.daysOverdue))!;
    row.amount = round2(row.amount + it.amount);
    row.count++;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Dívida do cliente                                                   */
/* ------------------------------------------------------------------ */

export type LateRules = { finePercent: number; interestMonthlyPercent: number };

export type OverdueInvoice = {
  id: string;
  description: string;
  dueDate: ISODate;
  /** Valor original, já com desconto */
  amount: number;
};

export type InvoiceToday = OverdueInvoice & { daysOverdue: number; fine: number; interest: number; total: number };

/** Contas vencidas do cliente com o valor de hoje (multa + juros), da mais antiga para a mais nova. */
export function summarizeDebt(invoices: OverdueInvoice[], today: ISODate, rules: LateRules) {
  const rows: InvoiceToday[] = invoices
    .map((inv) => {
      const late = lateCharges({
        amount: round2(inv.amount),
        dueDate: inv.dueDate,
        paidOn: today,
        finePercent: rules.finePercent,
        interestMonthlyPercent: rules.interestMonthlyPercent,
      });
      return { ...inv, daysOverdue: late.daysLate, fine: late.fine, interest: late.interest, total: late.total };
    })
    .sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : a.description.localeCompare(b.description)));
  const original = round2(rows.reduce((s, r) => s + r.amount, 0));
  const total = round2(rows.reduce((s, r) => s + r.total, 0));
  const maxDaysOverdue = rows.reduce((m, r) => Math.max(m, r.daysOverdue), 0);
  return {
    invoices: rows,
    original,
    total,
    fees: round2(total - original),
    maxDaysOverdue,
    oldestDueDate: rows[0]?.dueDate ?? null,
    stage: collectionStage(maxDaysOverdue),
  };
}

export type Debt = ReturnType<typeof summarizeDebt>;

/* ------------------------------------------------------------------ */
/* Fila: quem cobrar hoje                                              */
/* ------------------------------------------------------------------ */

export type ContactLite = {
  kind: "whatsapp" | "promessa" | "anotacao";
  createdAt: Date | string;
  promisedDate: ISODate | null;
};

export type QueueState =
  | { status: "cobrar"; reason: "nunca" | "prazo" | "promessa_quebrada"; lastContactOn: ISODate | null; brokenPromise: ISODate | null }
  | { status: "aguardando"; lastContactOn: ISODate; until: ISODate }
  | { status: "promessa"; promisedDate: ISODate; lastContactOn: ISODate | null };

const dayOf = (v: Date | string): ISODate => (typeof v === "string" && v.length === 10 ? v : toISODate(new Date(v)));

/** Registros que pertencem à cobrança atual: feitos no vencimento mais antigo em aberto ou depois. */
export function currentEpisode<T extends ContactLite>(contacts: T[], oldestDueDate: ISODate | null): T[] {
  if (!oldestDueDate) return [];
  return contacts
    .filter((c) => dayOf(c.createdAt) >= oldestDueDate)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

/**
 * Situação do cliente na fila de cobrança:
 * - promessa: prometeu pagar numa data que ainda não passou;
 * - cobrar: nunca foi cobrado nesta dívida, a promessa venceu sem pagamento,
 *   ou já passou o intervalo de espera desde a última mensagem;
 * - aguardando: recebeu mensagem há menos de `cooldownDays` dias.
 */
export function queueState({
  contacts,
  oldestDueDate,
  today,
  cooldownDays,
}: {
  contacts: ContactLite[];
  oldestDueDate: ISODate | null;
  today: ISODate;
  cooldownDays: number;
}): QueueState {
  const episode = currentEpisode(contacts, oldestDueDate);
  const lastMessage = episode.find((c) => c.kind === "whatsapp");
  const lastMessageOn = lastMessage ? dayOf(lastMessage.createdAt) : null;
  const lastContactOn = episode[0] ? dayOf(episode[0].createdAt) : null;
  const promise = episode.find((c) => c.kind === "promessa" && c.promisedDate);

  if (promise?.promisedDate && promise.promisedDate >= today) {
    return { status: "promessa", promisedDate: promise.promisedDate, lastContactOn };
  }
  // promessa vencida e ninguém cobrou depois dela: volta para o topo da fila
  if (promise?.promisedDate && (!lastMessageOn || lastMessageOn <= promise.promisedDate)) {
    return { status: "cobrar", reason: "promessa_quebrada", lastContactOn, brokenPromise: promise.promisedDate };
  }
  if (lastMessageOn && diffDays(lastMessageOn, today) < cooldownDays) {
    return { status: "aguardando", lastContactOn: lastMessageOn, until: addDays(lastMessageOn, cooldownDays) };
  }
  return { status: "cobrar", reason: lastMessageOn ? "prazo" : "nunca", lastContactOn, brokenPromise: null };
}

/** Ordem da fila: promessas quebradas, depois quem deve há mais tempo, depois quem deve mais. */
export function queueOrder(
  a: { state: QueueState; debt: Pick<Debt, "maxDaysOverdue" | "total"> },
  b: { state: QueueState; debt: Pick<Debt, "maxDaysOverdue" | "total"> },
) {
  const weight = (s: QueueState) => (s.status === "cobrar" ? (s.reason === "promessa_quebrada" ? 0 : 1) : s.status === "aguardando" ? 2 : 3);
  return weight(a.state) - weight(b.state) || b.debt.maxDaysOverdue - a.debt.maxDaysOverdue || b.debt.total - a.debt.total;
}

/* ------------------------------------------------------------------ */
/* Mensagem                                                            */
/* ------------------------------------------------------------------ */

export const TEMPLATE_PLACEHOLDERS = [
  { key: "cliente", description: "Primeiro nome (pessoa física) ou nome da empresa" },
  { key: "empresa", description: "Nome da sua empresa" },
  { key: "contas", description: "Contas vencidas, uma por linha, com vencimento e valor" },
  { key: "valor_total", description: "Total para pagar hoje, com multa e juros" },
  { key: "valor_original", description: "Soma dos valores sem encargos" },
  { key: "dias_atraso", description: "Dias de atraso da conta mais antiga" },
  { key: "vencimento", description: "Vencimento da conta mais antiga" },
  { key: "pix", description: "Pix copia e cola do total (some se não houver chave Pix)" },
  { key: "portal", description: "Link do portal do cliente (some se ele não tiver acesso)" },
] as const;

export type PlaceholderKey = (typeof TEMPLATE_PLACEHOLDERS)[number]["key"];

export const DEFAULT_TEMPLATES: Record<CollectionStage, string> = {
  lembrete: [
    "Olá, {cliente}! Tudo bem? Aqui é da {empresa}.",
    "Passando para lembrar que consta em aberto:",
    "{contas}",
    "Valor para pagamento hoje: *{valor_total}*.",
    "{pix}",
    "{portal}",
    "Se já pagou, desconsidere esta mensagem e, se puder, envie o comprovante por aqui. Obrigado!",
  ].join("\n\n"),
  cobranca: [
    "Olá, {cliente}. Aqui é da {empresa}.",
    "Ainda não identificamos o pagamento de:",
    "{contas}",
    "O valor atualizado para hoje, com multa e juros, é *{valor_total}*. Para manter as manutenções em dia, pedimos que regularize assim que possível.",
    "{pix}",
    "{portal}",
    "Se precisar combinar uma data ou já tiver pago, é só responder esta mensagem.",
  ].join("\n\n"),
  aviso_final: [
    "Prezado(a) {cliente},",
    "Constam em aberto com a {empresa}, há {dias_atraso} dias, os seguintes débitos:",
    "{contas}",
    "Total atualizado para hoje: *{valor_total}*.",
    "Pedimos que regularize o pagamento ou entre em contato para negociarmos. Sem a regularização, as visitas de manutenção do contrato podem ser suspensas.",
    "{pix}",
    "Estamos à disposição.",
  ].join("\n\n"),
};

/**
 * Preenche o modelo. Uma linha que só tinha marcadores vazios some (ex.: {pix} sem chave Pix);
 * marcadores desconhecidos ficam como estão, para a pessoa ver que digitou algo errado.
 */
export function renderTemplate(template: string, values: Partial<Record<PlaceholderKey, string>>) {
  const lines = template.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  for (const line of lines) {
    let had = false;
    const filled = line.replace(/\{([a-z_]+)\}/gi, (match, rawKey: string) => {
      const key = rawKey.toLowerCase() as PlaceholderKey;
      if (!(key in values)) return match;
      had = true;
      return values[key] ?? "";
    });
    if (had && filled.trim() === "") continue;
    out.push(filled.replace(/[ \t]+$/g, ""));
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Como chamar o cliente: primeiro nome para pessoa física, nome fantasia (ou razão social) para empresa. */
export function customerGreeting(c: { name: string | null | undefined; tradeName?: string | null; personType?: "pf" | "pj" | null }) {
  const name = (c.name ?? "").trim();
  if (c.personType === "pj") return (c.tradeName ?? "").trim() || name;
  if (!name) return "";
  if (/\b(ltda|me|eireli|s\.?a\.?|epp)\b/i.test(name)) return (c.tradeName ?? "").trim() || name;
  return name.split(/\s+/)[0] ?? name;
}

/** Uma linha por conta: descrição, vencimento e valor (com o valor de hoje se houver encargos). */
export function invoiceLines(invoices: InvoiceToday[]) {
  return invoices
    .map((i) => {
      const today = i.total > i.amount ? ` (${formatBRL(i.total)} hoje)` : "";
      return `• ${i.description}: venceu em ${formatDate(i.dueDate)}, ${formatBRL(i.amount)}${today}`;
    })
    .join("\n");
}

export function buildCollectionMessage({
  template,
  customer,
  companyName,
  debt,
  pixPayload,
  portalUrl,
}: {
  template: string;
  customer: Parameters<typeof customerGreeting>[0];
  companyName: string;
  debt: Debt;
  pixPayload?: string | null;
  portalUrl?: string | null;
}) {
  return renderTemplate(template, {
    cliente: customerGreeting(customer),
    empresa: companyName,
    contas: invoiceLines(debt.invoices),
    valor_total: formatBRL(debt.total),
    valor_original: formatBRL(debt.original),
    dias_atraso: String(debt.maxDaysOverdue),
    vencimento: debt.oldestDueDate ? formatDate(debt.oldestDueDate) : "",
    pix: pixPayload ? `Pix copia e cola:\n${pixPayload}` : "",
    portal: portalUrl ? `Se preferir, veja e pague pelo portal: ${portalUrl}` : "",
  });
}

/** txid do Pix de uma cobrança agrupada: o da própria conta quando é uma só, senão um por cliente e dia. */
export function collectionTxid(receivableIds: string[], customerId: string, today: ISODate) {
  if (receivableIds.length === 1) return `IMP${receivableIds[0].replace(/-/g, "").slice(0, 22)}`.toUpperCase();
  return `COB${today.replace(/-/g, "")}${customerId.replace(/-/g, "").slice(0, 14)}`.toUpperCase();
}
