import "server-only";
import { and, asc, desc, eq, gte, inArray, isNotNull, lt, lte, sql } from "drizzle-orm";
import { db, type Tx } from "@/db";
import { collectionContacts, customers, receivables, settings, user } from "@/db/schema";
import { addDays, todayISO, type ISODate } from "@/lib/dates";
import { formatBRL, formatDate } from "@/lib/format";
import { round2 } from "./core/billing";
import {
  DEFAULT_TEMPLATES,
  agingOf,
  currentEpisode,
  queueOrder,
  queueState,
  summarizeDebt,
  type CollectionStage,
  type Debt,
  type QueueState,
} from "./core/collections";
import { notifyCustomer, notifyStaff } from "./notify";
import { getSettings, type Settings } from "./settings";

type DbLike = Tx | typeof db;

/** Modelos de mensagem em uso (os da empresa ou os padrões). */
export function collectionTemplates(s: Settings): Record<CollectionStage, string> {
  return {
    lembrete: s.collectionTemplateReminder || DEFAULT_TEMPLATES.lembrete,
    cobranca: s.collectionTemplateNotice || DEFAULT_TEMPLATES.cobranca,
    aviso_final: s.collectionTemplateFinal || DEFAULT_TEMPLATES.aviso_final,
  };
}

export type CollectionCustomer = {
  id: string;
  code: number;
  name: string;
  tradeName: string | null;
  personType: "pf" | "pj";
  whatsapp: string | null;
  phone: string | null;
  hasPortal: boolean;
};

export type CollectionRow = {
  customer: CollectionCustomer;
  debt: Debt;
  /** Comprovantes enviados pelo portal ainda em conferência (não entram na cobrança) */
  inReview: number;
  state: QueueState;
  /** Registros da cobrança atual (mensagens, promessas e anotações) */
  episodeContacts: number;
  messagesSent: number;
  lastNote: string | null;
};

/**
 * Clientes com contas vencidas (mensalidades e serviços), com a dívida atualizada para hoje
 * e a situação na régua de cobrança. Ordem: quem precisa ser cobrado primeiro.
 */
export async function overdueCustomers(today: ISODate = todayISO()) {
  const s = await getSettings();
  const rules = { finePercent: s.lateFinePercent, interestMonthlyPercent: s.lateInterestMonthlyPercent };

  const open = await db
    .select({
      id: receivables.id,
      description: receivables.description,
      dueDate: receivables.dueDate,
      amount: receivables.amount,
      discount: receivables.discount,
      customerId: receivables.customerId,
      code: customers.code,
      name: customers.name,
      tradeName: customers.tradeName,
      personType: customers.personType,
      whatsapp: customers.whatsapp,
      phone: customers.phone,
      userId: customers.userId,
    })
    .from(receivables)
    .innerJoin(customers, eq(customers.id, receivables.customerId))
    .where(and(eq(receivables.status, "aberto"), lt(receivables.dueDate, today)))
    .orderBy(asc(receivables.dueDate));

  const byCustomer = new Map<string, { customer: CollectionCustomer; invoices: Parameters<typeof summarizeDebt>[0] }>();
  for (const r of open) {
    const id = r.customerId!;
    if (!byCustomer.has(id)) {
      byCustomer.set(id, {
        customer: {
          id,
          code: r.code,
          name: r.name,
          tradeName: r.tradeName,
          personType: r.personType,
          whatsapp: r.whatsapp,
          phone: r.phone,
          hasPortal: Boolean(r.userId),
        },
        invoices: [],
      });
    }
    byCustomer.get(id)!.invoices.push({ id: r.id, description: r.description, dueDate: r.dueDate, amount: round2(r.amount - r.discount) });
  }
  const ids = [...byCustomer.keys()];
  const oldest = open[0]?.dueDate ?? today;

  const [reviewRows, contactRows] = ids.length
    ? await Promise.all([
        db
          .select({ customerId: receivables.customerId, n: sql<number>`count(*)`.mapWith(Number) })
          .from(receivables)
          .where(and(eq(receivables.status, "em_analise"), inArray(receivables.customerId, ids)))
          .groupBy(receivables.customerId),
        db
          .select({
            customerId: collectionContacts.customerId,
            kind: collectionContacts.kind,
            createdAt: collectionContacts.createdAt,
            promisedDate: collectionContacts.promisedDate,
            note: collectionContacts.note,
          })
          .from(collectionContacts)
          .where(
            and(
              inArray(collectionContacts.customerId, ids),
              // só interessa o que foi feito a partir do vencimento mais antigo em aberto
              gte(collectionContacts.createdAt, new Date(`${oldest}T00:00:00-03:00`)),
            ),
          )
          .orderBy(desc(collectionContacts.createdAt)),
      ])
    : [[], []];

  const review = new Map(reviewRows.map((r) => [r.customerId, r.n]));
  const contactsBy = new Map<string, typeof contactRows>();
  for (const c of contactRows) {
    if (!contactsBy.has(c.customerId)) contactsBy.set(c.customerId, []);
    contactsBy.get(c.customerId)!.push(c);
  }

  const rows: CollectionRow[] = [...byCustomer.values()].map(({ customer, invoices }) => {
    const debt = summarizeDebt(invoices, today, rules);
    const contacts = contactsBy.get(customer.id) ?? [];
    const episode = currentEpisode(contacts, debt.oldestDueDate);
    return {
      customer,
      debt,
      inReview: review.get(customer.id) ?? 0,
      state: queueState({ contacts: episode, oldestDueDate: debt.oldestDueDate, today, cooldownDays: s.collectionCooldownDays }),
      episodeContacts: episode.length,
      messagesSent: episode.filter((c) => c.kind === "whatsapp").length,
      lastNote: episode.find((c) => c.note)?.note ?? null,
    };
  });
  rows.sort(queueOrder);

  const allInvoices = rows.flatMap((r) => r.debt.invoices);
  const totals = {
    customers: rows.length,
    invoices: allInvoices.length,
    original: round2(rows.reduce((t, r) => t + r.debt.original, 0)),
    today: round2(rows.reduce((t, r) => t + r.debt.total, 0)),
    toCharge: rows.filter((r) => r.state.status === "cobrar").length,
    waiting: rows.filter((r) => r.state.status === "aguardando").length,
    promised: rows.filter((r) => r.state.status === "promessa").length,
    brokenPromises: rows.filter((r) => r.state.status === "cobrar" && r.state.reason === "promessa_quebrada").length,
  };
  const aging = agingOf(allInvoices.map((i) => ({ daysOverdue: i.daysOverdue, amount: i.amount })));
  return { rows, totals, aging, settings: s, rules };
}

export type OverdueOverview = Awaited<ReturnType<typeof overdueCustomers>>;

/**
 * Indicadores do mês corrente para a central de cobrança: quanto do que venceu no mês ficou
 * sem pagar e quanto já foi recuperado de contas que estavam vencidas.
 */
export async function collectionMonthStats(today: ISODate = todayISO()) {
  const start = `${today.slice(0, 7)}-01`;
  const paidDay = sql`(${receivables.paidAt} at time zone 'America/Sao_Paulo')::date`;
  const [due, recovered] = await Promise.all([
    db
      .select({
        billed: sql<number>`coalesce(sum(${receivables.amount} - ${receivables.discount}), 0)`.mapWith(Number),
        overdue: sql<number>`coalesce(sum(${receivables.amount} - ${receivables.discount}) filter (where ${receivables.status} = 'aberto'), 0)`.mapWith(Number),
      })
      .from(receivables)
      .where(and(gte(receivables.dueDate, start), lt(receivables.dueDate, today), sql`${receivables.status} <> 'cancelado'`)),
    db
      .select({
        amount: sql<number>`coalesce(sum(coalesce(${receivables.paidAmount}, ${receivables.amount})), 0)`.mapWith(Number),
        count: sql<number>`count(*)`.mapWith(Number),
      })
      .from(receivables)
      .where(and(eq(receivables.status, "pago"), sql`${paidDay} >= ${start}`, sql`${paidDay} > ${receivables.dueDate}`)),
  ]);
  const billed = round2(due[0]?.billed ?? 0);
  const overdue = round2(due[0]?.overdue ?? 0);
  return {
    /** Vencido no mês até ontem e ainda sem pagamento, sobre o total que venceu no mês até ontem */
    rate: billed > 0 ? overdue / billed : null,
    billed,
    overdue,
    recovered: round2(recovered[0]?.amount ?? 0),
    recoveredCount: recovered[0]?.count ?? 0,
  };
}

/** Histórico da cobrança de um cliente (mais recentes primeiro). */
export async function collectionHistory(customerId: string, limit = 30) {
  return db
    .select({
      id: collectionContacts.id,
      kind: collectionContacts.kind,
      stage: collectionContacts.stage,
      amount: collectionContacts.amount,
      promisedDate: collectionContacts.promisedDate,
      note: collectionContacts.note,
      message: collectionContacts.message,
      receivableCount: sql<number>`coalesce(array_length(${collectionContacts.receivableIds}, 1), 0)`.mapWith(Number),
      createdAt: collectionContacts.createdAt,
      by: user.name,
    })
    .from(collectionContacts)
    .leftJoin(user, eq(user.id, collectionContacts.createdById))
    .where(eq(collectionContacts.customerId, customerId))
    .orderBy(desc(collectionContacts.createdAt))
    .limit(limit);
}

export type CollectionHistoryItem = Awaited<ReturnType<typeof collectionHistory>>[number];

/** Registra uma mensagem enviada, promessa de pagamento ou anotação. */
export async function logCollectionContact(
  tx: DbLike,
  input: {
    customerId: string;
    kind: "whatsapp" | "promessa" | "anotacao";
    stage?: CollectionStage | null;
    receivableIds?: string[];
    amount?: number | null;
    promisedDate?: ISODate | null;
    note?: string | null;
    message?: string | null;
    userId: string | null;
  },
) {
  const [row] = await tx
    .insert(collectionContacts)
    .values({
      customerId: input.customerId,
      kind: input.kind,
      stage: input.stage ?? null,
      receivableIds: input.receivableIds ?? [],
      amount: input.amount ?? null,
      promisedDate: input.promisedDate ?? null,
      note: input.note ?? null,
      message: input.message ?? null,
      createdById: input.userId,
    })
    .returning();
  return row;
}

/** Contas vencidas em aberto de um cliente (para conferir o que a tela mandou cobrar). */
export async function openOverdueIds(customerId: string, today: ISODate = todayISO()) {
  const rows = await db
    .select({ id: receivables.id })
    .from(receivables)
    .where(and(eq(receivables.customerId, customerId), eq(receivables.status, "aberto"), lt(receivables.dueDate, today)));
  return new Set(rows.map((r) => r.id));
}

/**
 * Rotina diária: avisa a equipe (e o cliente, no portal) sobre as contas que venceram desde o
 * último aviso. Roda uma vez por dia; se a rotina ficou parada, cobre no máximo os últimos 7 dias.
 */
export async function alertNewlyOverdue(today: ISODate = todayISO()) {
  const s = await getSettings();
  if (s.lastOverdueAlertOn && s.lastOverdueAlertOn >= today) return { count: 0, amount: 0, customers: 0 };
  // o aviso do dia L cobriu os vencimentos até L-1; agora vão de L (no máximo 7 dias atrás) até ontem
  const weekAgo = addDays(today, -7);
  const lower = s.lastOverdueAlertOn ? (s.lastOverdueAlertOn > weekAgo ? s.lastOverdueAlertOn : weekAgo) : addDays(today, -1);
  const fresh = await db
    .select({
      id: receivables.id,
      customerId: receivables.customerId,
      description: receivables.description,
      dueDate: receivables.dueDate,
      amount: receivables.amount,
      discount: receivables.discount,
    })
    .from(receivables)
    .where(
      and(
        eq(receivables.status, "aberto"),
        isNotNull(receivables.customerId),
        gte(receivables.dueDate, lower),
        lte(receivables.dueDate, addDays(today, -1)),
      ),
    );

  // marca antes de notificar: rodar a rotina duas vezes no mesmo dia não repete o aviso
  const [claimed] = await db
    .update(settings)
    .set({ lastOverdueAlertOn: today })
    .where(and(eq(settings.id, 1), sql`${settings.lastOverdueAlertOn} is distinct from ${today}::date`))
    .returning({ id: settings.id });
  if (!claimed || fresh.length === 0) return { count: 0, amount: 0, customers: 0 };

  for (const r of fresh) {
    await notifyCustomer(db, r.customerId, {
      title: "Pagamento em atraso",
      body: `${r.description} venceu em ${formatDate(r.dueDate)}. Pague pelo Pix no portal para evitar mais encargos. Se já pagou, envie o comprovante.`,
      link: "/portal/mensalidades",
    });
  }
  const amount = round2(fresh.reduce((t, r) => t + r.amount - r.discount, 0));
  const customerCount = new Set(fresh.map((r) => r.customerId)).size;
  const yesterdayOnly = fresh.every((r) => r.dueDate === addDays(today, -1));
  await notifyStaff(db, {
    title: fresh.length === 1 ? "Uma conta venceu sem pagamento" : `${fresh.length} contas venceram sem pagamento`,
    body: `${formatBRL(amount)} de ${customerCount === 1 ? "1 cliente" : `${customerCount} clientes`}${yesterdayOnly ? ", com vencimento ontem" : ""}. A mensagem de cobrança já está pronta para enviar pelo WhatsApp.`,
    link: "/admin/financeiro/cobranca",
  });
  return { count: fresh.length, amount, customers: customerCount };
}
