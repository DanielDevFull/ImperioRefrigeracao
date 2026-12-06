import { boolean, date, index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createdAt, money, timestamps } from "./_helpers";
import { user } from "./auth";
import { customers } from "./customers";
import type { MonthlyReportData } from "@/server/core/finance-report";
import {
  collectionContactKindEnum,
  financeCategoryTypeEnum,
  payableStatusEnum,
  paymentMethodEnum,
  receivableKindEnum,
  receivableStatusEnum,
} from "./enums";
import { suppliers } from "./inventory";
import { contracts } from "./maintenance";

export const financeCategories = pgTable("finance_categories", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  type: financeCategoryTypeEnum("type").notNull(),
  color: text("color").default("#3aa8ff").notNull(),
  active: boolean("active").default(true).notNull(),
  createdAt,
});

export const bankAccounts = pgTable("bank_accounts", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  initialBalance: money("initial_balance").default(0).notNull(),
  active: boolean("active").default(true).notNull(),
  createdAt,
});

/** Contas a receber — inclui as mensalidades dos contratos e serviços avulsos. */
export const receivables = pgTable(
  "receivables",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
    contractId: uuid("contract_id").references(() => contracts.id, { onDelete: "set null" }),
    workOrderId: uuid("work_order_id"),
    categoryId: uuid("category_id").references(() => financeCategories.id, {
      onDelete: "set null",
    }),
    kind: receivableKindEnum("kind").default("outro").notNull(),
    description: text("description").notNull(),
    /** Competência YYYY-MM (mensalidades) */
    competence: text("competence"),
    dueDate: date("due_date").notNull(),
    amount: money("amount").notNull(),
    discount: money("discount").default(0).notNull(),
    fine: money("fine").default(0).notNull(),
    interest: money("interest").default(0).notNull(),
    paidAmount: money("paid_amount"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    status: receivableStatusEnum("status").default("aberto").notNull(),
    paymentMethod: paymentMethodEnum("payment_method"),
    bankAccountId: uuid("bank_account_id").references(() => bankAccounts.id, {
      onDelete: "set null",
    }),
    /** Identificador usado no Pix (txid) */
    pixTxid: text("pix_txid"),
    /** Comprovante enviado pelo cliente no portal */
    proofUrl: text("proof_url"),
    proofSentAt: timestamp("proof_sent_at", { withTimezone: true }),
    /** Integração futura com gateway (Asaas, Mercado Pago...) */
    gatewayProvider: text("gateway_provider"),
    gatewayId: text("gateway_id"),
    notes: text("notes"),
    confirmedById: text("confirmed_by_id").references(() => user.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    index("receivables_due_idx").on(t.dueDate),
    index("receivables_customer_idx").on(t.customerId),
    index("receivables_status_idx").on(t.status),
    /** Uma mensalidade por contrato por competência */
    uniqueIndex("receivables_contract_competence_uq")
      .on(t.contractId, t.competence)
      .where(sql`${t.kind} = 'mensalidade'`),
  ],
);

export const payables = pgTable(
  "payables",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    supplierId: uuid("supplier_id").references(() => suppliers.id, { onDelete: "set null" }),
    categoryId: uuid("category_id").references(() => financeCategories.id, {
      onDelete: "set null",
    }),
    description: text("description").notNull(),
    documentNumber: text("document_number"),
    dueDate: date("due_date").notNull(),
    amount: money("amount").notNull(),
    paidAmount: money("paid_amount"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    status: payableStatusEnum("status").default("aberto").notNull(),
    paymentMethod: paymentMethodEnum("payment_method"),
    bankAccountId: uuid("bank_account_id").references(() => bankAccounts.id, {
      onDelete: "set null",
    }),
    purchaseOrderId: uuid("purchase_order_id"),
    commissionPayoutId: uuid("commission_payout_id"),
    attachmentUrl: text("attachment_url"),
    notes: text("notes"),
    ...timestamps,
  },
  (t) => [index("payables_due_idx").on(t.dueDate), index("payables_status_idx").on(t.status)],
);

/**
 * Régua de cobrança: cada mensagem enviada pelo WhatsApp, promessa de pagamento ou anotação
 * feita sobre um cliente com contas vencidas. Os registros feitos depois do vencimento mais antigo
 * ainda em aberto formam a cobrança atual; quando o cliente quita tudo, a próxima começa do zero.
 */
export const collectionContacts = pgTable(
  "collection_contacts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    kind: collectionContactKindEnum("kind").notNull(),
    /** Estágio da régua usado na mensagem: lembrete | cobranca | aviso_final */
    stage: text("stage"),
    /** Contas incluídas na mensagem */
    receivableIds: uuid("receivable_ids").array().default(sql`'{}'::uuid[]`).notNull(),
    /** Total atualizado (com multa e juros) no dia do contato */
    amount: money("amount"),
    /** Data prometida pelo cliente para pagar */
    promisedDate: date("promised_date"),
    note: text("note"),
    /** Texto enviado (para conferência no histórico) */
    message: text("message"),
    createdById: text("created_by_id").references(() => user.id, { onDelete: "set null" }),
    createdAt,
  },
  (t) => [index("collection_contacts_customer_idx").on(t.customerId, t.createdAt)],
);

/**
 * Resumo financeiro de um mês fechado (gerado pela rotina no dia configurado, padrão dia 5,
 * ou à mão). Fica salvo como foto do momento para comparar meses.
 */
export const financeReports = pgTable("finance_reports", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** Mês do resumo, YYYY-MM */
  period: text("period").notNull().unique(),
  data: jsonb("data").$type<MonthlyReportData>().notNull(),
  /** "cron" ou "manual:<e-mail>" */
  triggeredBy: text("triggered_by"),
  generatedAt: timestamp("generated_at", { withTimezone: true }).defaultNow().notNull(),
  ...timestamps,
});
