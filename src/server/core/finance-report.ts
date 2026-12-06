/**
 * Resumo financeiro mensal (regras puras): qual mês fechar, destaques em texto
 * e a versão para compartilhar pelo WhatsApp.
 */
import { addCompetence, type ISODate } from "@/lib/dates";
import { formatBRL, formatCompetence, formatPercent } from "@/lib/format";
import { round2 } from "./billing";

export type HighlightTone = "mint" | "brass" | "red" | "ice";

export type MonthlyReportData = {
  version: 1;
  /** Mês fechado, YYYY-MM */
  period: string;
  /** Dia em que a foto foi tirada */
  generatedOn: ISODate;
  /** Regime de caixa: o que entrou e saiu de fato no mês */
  cash: {
    received: number;
    paid: number;
    result: number;
    /** resultado / recebido (null sem recebimentos) */
    margin: number | null;
    openingBalance: number;
    closingBalance: number;
  };
  previous: { period: string; received: number; paid: number; result: number; delinquencyRate: number | null };
  revenueByKind: { kind: string; total: number }[];
  revenueByCategory: { name: string; total: number }[];
  expenseByCategory: { name: string; color: string | null; total: number }[];
  /** Contas a receber com vencimento no mês (competência pelo vencimento) */
  billing: {
    billed: number;
    billedCount: number;
    /** Já recebido dessas contas, até a data do resumo */
    received: number;
    paidOnTime: number;
    paidOnTimeCount: number;
    paidLate: number;
    paidLateCount: number;
    open: number;
    openCount: number;
  };
  /** Situação no primeiro dia do mês seguinte (o mês acabou de fechar) */
  delinquency: {
    /** Do que venceu no mês, quanto ficou sem pagar no fim dele (null sem vencimentos) */
    rate: number | null;
    periodOverdue: number;
    /** Tudo o que estava vencido e sem pagar no fim do mês, de qualquer mês */
    total: number;
    count: number;
    customers: number;
    aging: { label: string; amount: number; count: number }[];
    topDebtors: { customerId: string | null; name: string; amount: number; daysOverdue: number; invoices: number }[];
  };
  /** Recebido no mês de contas que já estavam vencidas */
  recovered: { amount: number; count: number };
  recurring: {
    activeContracts: number;
    mrr: number;
    newContracts: number;
    newMrr: number;
    endedContracts: number;
    endedMrr: number;
  };
  /** Mês seguinte, como estava no dia do resumo */
  outlook: { period: string; toReceive: number; toReceiveCount: number; toPay: number; toPayCount: number };
  highlights: { tone: HighlightTone; text: string }[];
};

/**
 * Mês que deve estar fechado hoje: o anterior, a partir do dia configurado
 * (antes disso, ainda não é hora: os últimos pagamentos do mês podem estar em conferência).
 */
export function periodToClose(today: ISODate, reportDay: number): string | null {
  const day = Number(today.slice(8, 10));
  if (day < Math.min(Math.max(1, reportDay), 28)) return null;
  return addCompetence(today.slice(0, 7), -1);
}

/** Variação relativa (0,12 = +12%); null quando a base é zero. */
export function change(current: number, previous: number): number | null {
  if (!previous) return null;
  return Math.round(((current - previous) / Math.abs(previous)) * 10_000) / 10_000;
}

const signedPct = (r: number) => `${r > 0 ? "+" : ""}${formatPercent(r)}`;
const monthName = (period: string) => formatCompetence(period).replace(/ de \d{4}$/, "");

/** Frases curtas com o que mais importa no mês, na ordem de relevância (no máximo 6). */
export function buildHighlights(d: Omit<MonthlyReportData, "highlights">): MonthlyReportData["highlights"] {
  const out: MonthlyReportData["highlights"] = [];
  const prevName = monthName(d.previous.period);

  if (d.cash.received === 0 && d.cash.paid === 0) {
    out.push({ tone: "ice", text: "Nenhum recebimento ou pagamento confirmado no mês." });
  } else if (d.cash.result > 0) {
    out.push({
      tone: "mint",
      text: `Resultado positivo de ${formatBRL(d.cash.result)}${d.cash.margin != null ? `, margem de ${formatPercent(d.cash.margin)}` : ""}.`,
    });
  } else if (d.cash.result < 0) {
    out.push({ tone: "red", text: `As despesas superaram as receitas em ${formatBRL(-d.cash.result)}.` });
  } else {
    out.push({ tone: "brass", text: "Receitas e despesas empataram no mês." });
  }

  const receivedChange = change(d.cash.received, d.previous.received);
  if (receivedChange != null && Math.abs(receivedChange) >= 0.05) {
    out.push({
      tone: receivedChange > 0 ? "mint" : "brass",
      text: `Recebimentos ${formatPercent(Math.abs(receivedChange))} ${receivedChange > 0 ? "acima" : "abaixo"} de ${prevName}.`,
    });
  }

  if (d.delinquency.rate != null) {
    const r = d.delinquency.rate;
    const prev = d.previous.delinquencyRate;
    const versus = prev != null ? ` (em ${prevName}, ${formatPercent(prev)})` : "";
    out.push({
      tone: r >= 0.1 ? "red" : r >= 0.05 ? "brass" : "mint",
      text:
        r === 0
          ? `Todas as contas que venceram no mês foram pagas${versus}.`
          : `Inadimplência de ${formatPercent(r)} sobre o que venceu no mês: ${formatBRL(d.delinquency.periodOverdue)} sem pagamento${versus}.`,
    });
  }

  if (d.billing.billedCount > 0 && d.billing.paidOnTimeCount < d.billing.billedCount) {
    const share = d.billing.paidOnTimeCount / d.billing.billedCount;
    out.push({
      tone: share >= 0.8 ? "mint" : "brass",
      text: `${formatPercent(share)} das contas foram pagas até o vencimento (${d.billing.paidOnTimeCount} de ${d.billing.billedCount}).`,
    });
  }

  const top = d.delinquency.topDebtors[0];
  if (top) {
    out.push({
      tone: top.daysOverdue > 30 ? "red" : "brass",
      text: `Maior devedor: ${top.name}, ${formatBRL(top.amount)} em atraso há ${top.daysOverdue} ${top.daysOverdue === 1 ? "dia" : "dias"}.`,
    });
  }

  if (d.recurring.newContracts > 0) {
    out.push({
      tone: "mint",
      text: `${d.recurring.newContracts === 1 ? "1 contrato novo somou" : `${d.recurring.newContracts} contratos novos somaram`} ${formatBRL(d.recurring.newMrr)} à receita recorrente.`,
    });
  }
  if (d.recurring.endedContracts > 0) {
    out.push({
      tone: "brass",
      text: `${d.recurring.endedContracts === 1 ? "1 contrato encerrado" : `${d.recurring.endedContracts} contratos encerrados`}: ${formatBRL(d.recurring.endedMrr)} a menos por mês.`,
    });
  }

  const biggest = d.expenseByCategory[0];
  if (biggest && d.cash.paid > 0) {
    out.push({ tone: "ice", text: `Maior despesa: ${biggest.name}, ${formatPercent(biggest.total / d.cash.paid)} das saídas.` });
  }

  const gap = round2(d.outlook.toReceive - d.outlook.toPay);
  if (gap < 0) {
    out.push({
      tone: "red",
      text: `Para ${monthName(d.outlook.period)}, as contas a pagar em aberto superam as a receber em ${formatBRL(-gap)}.`,
    });
  }

  return out.slice(0, 6);
}

/** Texto para mandar ao sócio ou ao contador pelo WhatsApp. */
export function reportWhatsappText(d: MonthlyReportData, companyName: string, url?: string | null) {
  const receivedChange = change(d.cash.received, d.previous.received);
  const lines = [
    `*Resumo financeiro de ${formatCompetence(d.period)}*`,
    companyName,
    "",
    `*Recebido:* ${formatBRL(d.cash.received)}${receivedChange != null ? ` (${signedPct(receivedChange)} sobre ${monthName(d.previous.period)})` : ""}`,
    `*Pago:* ${formatBRL(d.cash.paid)}`,
    `*Resultado:* ${formatBRL(d.cash.result)}${d.cash.margin != null ? ` (margem de ${formatPercent(d.cash.margin)})` : ""}`,
    `*Saldo no fim do mês:* ${formatBRL(d.cash.closingBalance)}`,
    "",
    d.delinquency.rate != null
      ? `*Inadimplência do mês:* ${formatPercent(d.delinquency.rate)}`
      : "*Inadimplência do mês:* sem vencimentos",
    `*Em atraso no fim do mês:* ${formatBRL(d.delinquency.total)}${d.delinquency.customers ? ` (${d.delinquency.customers} ${d.delinquency.customers === 1 ? "cliente" : "clientes"})` : ""}`,
    `*Receita recorrente:* ${formatBRL(d.recurring.mrr)} (${d.recurring.activeContracts} ${d.recurring.activeContracts === 1 ? "contrato" : "contratos"})`,
  ];
  if (d.highlights.length) {
    lines.push("", "*Destaques*", ...d.highlights.map((h) => `• ${h.text}`));
  }
  if (url) lines.push("", `Resumo completo: ${url}`);
  return lines.join("\n");
}

/** Lê o JSON salvo, tolerando resumos gravados por versões futuras/antigas. */
export function isMonthlyReportData(v: unknown): v is MonthlyReportData {
  return !!v && typeof v === "object" && (v as { version?: unknown }).version === 1 && typeof (v as { period?: unknown }).period === "string";
}
