"use server";

import { revalidatePath } from "next/cache";
import { type ActionState, runAction } from "@/lib/action";
import { assertRole } from "@/lib/auth/session";
import { formatCompetence } from "@/lib/format";
import { generateMonthlyReport } from "@/server/finance-report";

/** Gera (ou refaz com os lançamentos de agora) o resumo de um mês já encerrado. */
export async function generateReportAction(period: string): Promise<ActionState> {
  return runAction(async () => {
    const user = await assertRole(["admin", "gestor"]);
    await generateMonthlyReport({ period, triggeredBy: `manual:${user.email}` });
    revalidatePath("/admin/financeiro/resumos");
    revalidatePath(`/admin/financeiro/resumos/${period}`);
    revalidatePath("/admin/financeiro");
    return { ok: true, message: `Resumo de ${formatCompetence(period)} atualizado`, id: period };
  });
}
