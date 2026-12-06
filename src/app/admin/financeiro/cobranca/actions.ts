"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { type ActionState, formValues, runAction, zodFieldErrors } from "@/lib/action";
import { assertRole } from "@/lib/auth/session";
import { addDays, todayISO } from "@/lib/dates";
import { summarizeDebt, isCollectionStage } from "@/server/core/collections";
import { collectionHistory, logCollectionContact, openOverdueIds } from "@/server/collections";
import { getSettings } from "@/server/settings";
import { receivables } from "@/db/schema";
import { inArray } from "drizzle-orm";

const STAFF = ["admin", "gestor"] as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function refresh() {
  revalidatePath("/admin/financeiro/cobranca");
  revalidatePath("/admin/financeiro");
}

/**
 * Registra a mensagem de cobrança que acabou de ser aberta no WhatsApp.
 * O total é recalculado aqui (multa e juros de hoje) só com as contas vencidas do próprio cliente.
 */
export async function logCollectionMessage(input: {
  customerId: string;
  stage: string;
  receivableIds: string[];
  message: string;
}): Promise<ActionState> {
  return runAction(async () => {
    const user = await assertRole([...STAFF]);
    if (!UUID_RE.test(input.customerId)) throw new Error("Cliente inválido.");
    const today = todayISO();
    const valid = await openOverdueIds(input.customerId, today);
    const ids = [...new Set(input.receivableIds)].filter((id) => valid.has(id));
    if (!ids.length) throw new Error("Estas contas não estão mais vencidas. Atualize a página.");
    const s = await getSettings();
    const rows = await db
      .select({ id: receivables.id, description: receivables.description, dueDate: receivables.dueDate, amount: receivables.amount, discount: receivables.discount })
      .from(receivables)
      .where(inArray(receivables.id, ids));
    const debt = summarizeDebt(
      rows.map((r) => ({ ...r, amount: r.amount - r.discount })),
      today,
      { finePercent: s.lateFinePercent, interestMonthlyPercent: s.lateInterestMonthlyPercent },
    );
    await logCollectionContact(db, {
      customerId: input.customerId,
      kind: "whatsapp",
      stage: isCollectionStage(input.stage) ? input.stage : debt.stage,
      receivableIds: ids,
      amount: debt.total,
      message: input.message.slice(0, 4000),
      userId: user.id,
    });
    refresh();
    return { ok: true, message: "Cobrança registrada" };
  });
}

const contactSchema = z
  .object({
    customerId: z.string().regex(UUID_RE, "Cliente inválido."),
    kind: z.enum(["promessa", "anotacao"], { error: "Escolha o tipo de registro." }),
    promisedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Escolha a data prometida.").nullable(),
    note: z.string().max(500, "Use no máximo 500 caracteres.").nullable(),
  })
  .superRefine((v, ctx) => {
    if (v.kind === "promessa" && !v.promisedDate) ctx.addIssue({ code: "custom", path: ["promisedDate"], message: "Escolha a data prometida." });
    if (v.kind === "anotacao" && !v.note) ctx.addIssue({ code: "custom", path: ["note"], message: "Escreva o que foi conversado." });
  });

/** Promessa de pagamento ou anotação de um contato (ligação, conversa no balcão…). */
export async function registerCollectionContact(_prev: ActionState, fd: FormData): Promise<ActionState> {
  return runAction(async () => {
    const user = await assertRole([...STAFF]);
    const f = formValues(fd);
    const parsed = contactSchema.safeParse({
      customerId: f.str("customerId") ?? "",
      kind: f.str("kind") ?? undefined,
      promisedDate: f.str("promisedDate"),
      note: f.str("note"),
    });
    if (!parsed.success) return { ok: false, error: "Confira os campos destacados.", fieldErrors: zodFieldErrors(parsed.error) };
    const v = parsed.data;
    const today = todayISO();
    if (v.kind === "promessa" && v.promisedDate && (v.promisedDate < today || v.promisedDate > addDays(today, 90))) {
      return { ok: false, error: "Confira os campos destacados.", fieldErrors: { promisedDate: "Escolha uma data entre hoje e os próximos 90 dias." } };
    }
    const open = await openOverdueIds(v.customerId, today);
    if (!open.size) return { ok: false, error: "Este cliente não tem mais contas vencidas. Atualize a página." };
    await logCollectionContact(db, {
      customerId: v.customerId,
      kind: v.kind,
      receivableIds: [...open],
      promisedDate: v.kind === "promessa" ? v.promisedDate : null,
      note: v.note,
      userId: user.id,
    });
    refresh();
    return { ok: true, message: v.kind === "promessa" ? "Promessa registrada" : "Anotação registrada" };
  });
}

/** Histórico da cobrança de um cliente, para o diálogo da tela. */
export async function loadCollectionHistory(customerId: string) {
  await assertRole([...STAFF]);
  if (!UUID_RE.test(customerId)) return [];
  return collectionHistory(customerId);
}
