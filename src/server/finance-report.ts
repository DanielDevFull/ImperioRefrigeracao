import "server-only";
import { and, desc, eq, gte, inArray, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { bankAccounts, contracts, customers, financeCategories, financeReports, payables, receivables } from "@/db/schema";
import { addCompetence, addDays, diffDays, endOfMonth, todayISO, toISODate, type ISODate } from "@/lib/dates";
import { formatBRL, formatCompetence, formatPercent } from "@/lib/format";
import { round2 } from "./core/billing";
import { agingOf } from "./core/collections";
import { buildHighlights, isMonthlyReportData, periodToClose, type MonthlyReportData } from "./core/finance-report";
import { notifyStaff } from "./notify";
import { getSettings } from "./settings";

const TZ_SQL = sql.raw(`'America/Sao_Paulo'`);
const recPaidMonth = sql<string>`to_char(${receivables.paidAt} at time zone ${TZ_SQL}, 'YYYY-MM')`;
const payPaidMonth = sql<string>`to_char(${payables.paidAt} at time zone ${TZ_SQL}, 'YYYY-MM')`;
const recPaidDay = sql<string | null>`((${receivables.paidAt} at time zone ${TZ_SQL})::date)::text`;
const recPaidSum = sql<number>`coalesce(sum(coalesce(${receivables.paidAmount}, ${receivables.amount})), 0)`.mapWith(Number);
const payPaidSum = sql<number>`coalesce(sum(coalesce(${payables.paidAmount}, ${payables.amount})), 0)`.mapWith(Number);
const net = (r: { amount: number; discount: number }) => round2(r.amount - r.discount);

/** Contas que venceram num intervalo e o que aconteceu com elas (para faturamento e inadimplência). */
async function dueBetween(start: ISODate, end: ISODate) {
  return db
    .select({
      dueDate: receivables.dueDate,
      amount: receivables.amount,
      discount: receivables.discount,
      status: receivables.status,
      paidDay: recPaidDay,
    })
    .from(receivables)
    .where(and(gte(receivables.dueDate, start), lte(receivables.dueDate, end), ne(receivables.status, "cancelado")));
}

type DueRow = Awaited<ReturnType<typeof dueBetween>>[number];

/** Sem pagamento no dia `ref` (o primeiro dia depois do mês): aberta, em análise ou paga depois. */
const unpaidAt = (r: { status: string; paidDay: string | null }, ref: ISODate) => r.status !== "pago" || !r.paidDay || r.paidDay >= ref;

function billingOf(rows: DueRow[], ref: ISODate) {
  const b = { billed: 0, billedCount: 0, received: 0, paidOnTime: 0, paidOnTimeCount: 0, paidLate: 0, paidLateCount: 0, open: 0, openCount: 0 };
  let overdueAtRef = 0;
  for (const r of rows) {
    const v = net(r);
    b.billed += v;
    b.billedCount++;
    if (r.status === "pago" && r.paidDay) {
      b.received += v;
      if (r.paidDay <= r.dueDate) {
        b.paidOnTime += v;
        b.paidOnTimeCount++;
      } else {
        b.paidLate += v;
        b.paidLateCount++;
      }
    } else {
      b.open += v;
      b.openCount++;
    }
    if (unpaidAt(r, ref)) overdueAtRef += v;
  }
  const rounded = Object.fromEntries(Object.entries(b).map(([k, v]) => [k, k.endsWith("Count") ? v : round2(v)])) as typeof b;
  return { billing: rounded, overdueAtRef: round2(overdueAtRef), rate: b.billed > 0 ? round2(overdueAtRef) / round2(b.billed) : null };
}

/**
 * Monta o resumo de um mês fechado a partir dos lançamentos:
 * caixa (regime de caixa), faturamento do mês, inadimplência no fim do mês, recorrência e o mês seguinte.
 */
export async function buildMonthlyReport(period: string, today: ISODate = todayISO()): Promise<MonthlyReportData> {
  const start = `${period}-01`;
  const end = endOfMonth(start);
  const ref = addDays(end, 1);
  const prevPeriod = addCompetence(period, -1);
  const prevStart = `${prevPeriod}-01`;
  const nextPeriod = addCompetence(period, 1);
  const nextStart = `${nextPeriod}-01`;

  const [recByMonth, payByMonth, initial, recCats, recKinds, payCats, dueRows, unpaid, recovered, contractRows, nextRec, nextPay] =
    await Promise.all([
      db.select({ month: recPaidMonth, total: recPaidSum }).from(receivables).where(eq(receivables.status, "pago")).groupBy(recPaidMonth),
      db.select({ month: payPaidMonth, total: payPaidSum }).from(payables).where(eq(payables.status, "pago")).groupBy(payPaidMonth),
      db.select({ total: sql<number>`coalesce(sum(${bankAccounts.initialBalance}), 0)`.mapWith(Number) }).from(bankAccounts),
      db
        .select({ name: financeCategories.name, total: recPaidSum })
        .from(receivables)
        .leftJoin(financeCategories, eq(financeCategories.id, receivables.categoryId))
        .where(and(eq(receivables.status, "pago"), sql`${recPaidMonth} = ${period}`))
        .groupBy(financeCategories.name),
      db
        .select({ kind: receivables.kind, total: recPaidSum })
        .from(receivables)
        .where(and(eq(receivables.status, "pago"), sql`${recPaidMonth} = ${period}`))
        .groupBy(receivables.kind),
      db
        .select({ name: financeCategories.name, color: financeCategories.color, total: payPaidSum })
        .from(payables)
        .leftJoin(financeCategories, eq(financeCategories.id, payables.categoryId))
        .where(and(eq(payables.status, "pago"), sql`${payPaidMonth} = ${period}`))
        .groupBy(financeCategories.name, financeCategories.color),
      dueBetween(prevStart, end),
      // Tudo o que estava vencido e sem pagamento no primeiro dia depois do mês
      db
        .select({
          dueDate: receivables.dueDate,
          amount: receivables.amount,
          discount: receivables.discount,
          status: receivables.status,
          paidDay: recPaidDay,
          customerId: receivables.customerId,
          customerName: sql<string | null>`coalesce(${customers.tradeName}, ${customers.name})`,
        })
        .from(receivables)
        .leftJoin(customers, eq(customers.id, receivables.customerId))
        .where(
          and(
            ne(receivables.status, "cancelado"),
            lt(receivables.dueDate, ref),
            or(isNull(receivables.paidAt), sql`${recPaidDay} >= ${ref}`),
          ),
        ),
      db
        .select({
          amount: sql<number>`coalesce(sum(coalesce(${receivables.paidAmount}, ${receivables.amount})), 0)`.mapWith(Number),
          count: sql<number>`count(*)`.mapWith(Number),
        })
        .from(receivables)
        .where(and(eq(receivables.status, "pago"), sql`${recPaidMonth} = ${period}`, sql`${recPaidDay} > ${receivables.dueDate}::text`)),
      db
        .select({
          monthlyAmount: contracts.monthlyAmount,
          startDate: contracts.startDate,
          endDate: contracts.endDate,
          status: contracts.status,
          updatedAt: contracts.updatedAt,
        })
        .from(contracts),
      db
        .select({ amount: receivables.amount, discount: receivables.discount })
        .from(receivables)
        .where(
          and(
            inArray(receivables.status, ["aberto", "em_analise"]),
            gte(receivables.dueDate, nextStart),
            lte(receivables.dueDate, endOfMonth(nextStart)),
          ),
        ),
      db
        .select({ amount: payables.amount })
        .from(payables)
        .where(and(eq(payables.status, "aberto"), gte(payables.dueDate, nextStart), lte(payables.dueDate, endOfMonth(nextStart)))),
    ]);

  // Caixa
  const recMap = new Map(recByMonth.map((r) => [r.month, r.total]));
  const payMap = new Map(payByMonth.map((r) => [r.month, r.total]));
  const before = (m: Map<string, number>) => [...m].reduce((t, [k, v]) => (k < period ? t + v : t), 0);
  const openingBalance = round2((initial[0]?.total ?? 0) + before(recMap) - before(payMap));
  const received = round2(recMap.get(period) ?? 0);
  const paid = round2(payMap.get(period) ?? 0);
  const result = round2(received - paid);

  // Faturamento e inadimplência do mês e do anterior
  const current = billingOf(
    dueRows.filter((r) => r.dueDate >= start),
    ref,
  );
  const previous = billingOf(
    dueRows.filter((r) => r.dueDate < start),
    start,
  );

  // Estoque de atraso no fim do mês
  const unpaidRows = unpaid.filter((r) => unpaidAt(r, ref));
  const debtors = new Map<string, { customerId: string | null; name: string; amount: number; daysOverdue: number; invoices: number }>();
  for (const r of unpaidRows) {
    const key = r.customerId ?? "sem-cliente";
    const days = diffDays(r.dueDate, ref);
    const cur = debtors.get(key) ?? { customerId: r.customerId, name: r.customerName ?? "Sem cliente", amount: 0, daysOverdue: 0, invoices: 0 };
    cur.amount = round2(cur.amount + net(r));
    cur.daysOverdue = Math.max(cur.daysOverdue, days);
    cur.invoices++;
    debtors.set(key, cur);
  }
  const aging = agingOf(unpaidRows.map((r) => ({ daysOverdue: diffDays(r.dueDate, ref), amount: net(r) }))).map(({ label, amount, count }) => ({
    label,
    amount,
    count,
  }));

  // Recorrência: contratos ativos no último dia do mês, novos e encerrados no mês
  let activeContracts = 0;
  let mrr = 0;
  let newContracts = 0;
  let newMrr = 0;
  let endedContracts = 0;
  let endedMrr = 0;
  for (const c of contractRows) {
    if (c.status === "ativo" && c.startDate <= end && (!c.endDate || c.endDate >= end)) {
      activeContracts++;
      mrr += c.monthlyAmount;
    }
    if (c.startDate >= start && c.startDate <= end && c.status !== "cancelado") {
      newContracts++;
      newMrr += c.monthlyAmount;
    }
    const closedDay = c.endDate ?? (c.status === "cancelado" || c.status === "encerrado" ? toISODate(c.updatedAt) : null);
    if (closedDay && closedDay >= start && closedDay <= end && c.startDate < start) {
      endedContracts++;
      endedMrr += c.monthlyAmount;
    }
  }

  const byTotal = (a: { total: number }, b: { total: number }) => b.total - a.total;
  const data: Omit<MonthlyReportData, "highlights"> = {
    version: 1,
    period,
    generatedOn: today,
    cash: {
      received,
      paid,
      result,
      margin: received > 0 ? result / received : null,
      openingBalance,
      closingBalance: round2(openingBalance + result),
    },
    previous: {
      period: prevPeriod,
      received: round2(recMap.get(prevPeriod) ?? 0),
      paid: round2(payMap.get(prevPeriod) ?? 0),
      result: round2((recMap.get(prevPeriod) ?? 0) - (payMap.get(prevPeriod) ?? 0)),
      delinquencyRate: previous.rate,
    },
    revenueByKind: recKinds.map((k) => ({ kind: k.kind, total: round2(k.total) })).sort(byTotal),
    revenueByCategory: recCats.map((c) => ({ name: c.name ?? "Sem categoria", total: round2(c.total) })).sort(byTotal),
    expenseByCategory: payCats.map((c) => ({ name: c.name ?? "Sem categoria", color: c.color, total: round2(c.total) })).sort(byTotal),
    billing: current.billing,
    delinquency: {
      rate: current.rate,
      periodOverdue: current.overdueAtRef,
      total: round2(unpaidRows.reduce((t, r) => t + net(r), 0)),
      count: unpaidRows.length,
      customers: new Set(unpaidRows.map((r) => r.customerId ?? "sem-cliente")).size,
      aging,
      topDebtors: [...debtors.values()].sort((a, b) => b.amount - a.amount || b.daysOverdue - a.daysOverdue).slice(0, 5),
    },
    recovered: { amount: round2(recovered[0]?.amount ?? 0), count: recovered[0]?.count ?? 0 },
    recurring: {
      activeContracts,
      mrr: round2(mrr),
      newContracts,
      newMrr: round2(newMrr),
      endedContracts,
      endedMrr: round2(endedMrr),
    },
    outlook: {
      period: nextPeriod,
      toReceive: round2(nextRec.reduce((t, r) => t + net(r), 0)),
      toReceiveCount: nextRec.length,
      toPay: round2(nextPay.reduce((t, r) => t + r.amount, 0)),
      toPayCount: nextPay.length,
    },
  };
  return { ...data, highlights: buildHighlights(data) };
}

/** Gera (ou refaz) e salva o resumo de um mês. */
export async function generateMonthlyReport({
  period,
  triggeredBy,
  notify = false,
  today = todayISO(),
}: {
  period: string;
  triggeredBy: string;
  notify?: boolean;
  today?: ISODate;
}) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw new Error("Mês inválido.");
  if (period >= today.slice(0, 7)) throw new Error("Só dá para fechar o resumo de um mês que já terminou.");
  const data = await buildMonthlyReport(period, today);
  const now = new Date();
  const [row] = await db
    .insert(financeReports)
    .values({ period, data, triggeredBy, generatedAt: now })
    .onConflictDoUpdate({ target: financeReports.period, set: { data, triggeredBy, generatedAt: now } })
    .returning();
  if (notify) {
    const d = data;
    await notifyStaff(db, {
      title: `Resumo financeiro de ${formatCompetence(period)}`,
      body: `Resultado de ${formatBRL(d.cash.result)}${d.cash.margin != null ? ` (margem de ${formatPercent(d.cash.margin)})` : ""}${
        d.delinquency.rate != null ? `, inadimplência de ${formatPercent(d.delinquency.rate)}` : ""
      }. Veja os destaques do mês.`,
      link: `/admin/financeiro/resumos/${period}`,
    });
  }
  return row;
}

/**
 * Rotina diária: a partir do dia configurado (padrão 5), fecha o resumo do mês anterior se ele
 * ainda não existe. Se a rotina não rodou no dia, fecha no primeiro dia em que rodar.
 */
export async function ensureMonthlyReport(today: ISODate = todayISO(), triggeredBy = "cron") {
  const s = await getSettings();
  const period = periodToClose(today, s.monthlyReportDay);
  if (!period) return null;
  const exists = await db.query.financeReports.findFirst({ where: eq(financeReports.period, period), columns: { id: true } });
  if (exists) return null;
  await generateMonthlyReport({ period, triggeredBy, notify: true, today });
  return period;
}

export async function listMonthlyReports(limit = 24) {
  const rows = await db
    .select()
    .from(financeReports)
    .orderBy(desc(financeReports.period))
    .limit(limit);
  return rows.flatMap((r) => (isMonthlyReportData(r.data) ? [{ ...r, data: r.data }] : []));
}

export async function getMonthlyReport(period: string) {
  const row = await db.query.financeReports.findFirst({ where: eq(financeReports.period, period) });
  return row && isMonthlyReportData(row.data) ? { ...row, data: row.data } : null;
}

export type StoredMonthlyReport = NonNullable<Awaited<ReturnType<typeof getMonthlyReport>>>;
