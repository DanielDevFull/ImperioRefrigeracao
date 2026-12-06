"use client";

import { useEffect, useState, useTransition } from "react";
import { CalendarCheck, Loader2, MessageCircle, NotebookPen } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatBRL, formatDate, formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { isCollectionStage } from "@/server/core/collections";
import type { CollectionHistoryItem } from "@/server/collections";
import { loadCollectionHistory } from "../actions";
import type { CollectionRow } from "../_lib/types";
import { StageBadge } from "./stage-badge";

const ICON = { whatsapp: MessageCircle, promessa: CalendarCheck, anotacao: NotebookPen } as const;

/** Linha do tempo da cobrança do cliente: mensagens, promessas e anotações. */
export function HistoryDialog({ row, open, onOpenChange }: { row: CollectionRow; open: boolean; onOpenChange: (v: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-xl font-semibold text-silver">Histórico de cobrança</DialogTitle>
          <DialogDescription>{row.customer.tradeName || row.customer.name}</DialogDescription>
        </DialogHeader>
        {open && <Timeline key={row.customer.id} customerId={row.customer.id} oldestDueDate={row.debt.oldestDueDate} />}
      </DialogContent>
    </Dialog>
  );
}

function Timeline({ customerId, oldestDueDate }: { customerId: string; oldestDueDate: string | null }) {
  const [items, setItems] = useState<CollectionHistoryItem[] | null>(null);
  const [pending, start] = useTransition();
  useEffect(() => {
    start(async () => setItems(await loadCollectionHistory(customerId)));
  }, [customerId]);

  if (!items || pending)
    return (
      <p className="flex items-center gap-2 py-8 text-sm text-steel">
        <Loader2 className="size-4 animate-spin" />
        Carregando histórico…
      </p>
    );
  if (!items.length)
    return <p className="py-8 text-center text-sm text-steel">Nenhuma cobrança registrada para este cliente ainda.</p>;

  const startOfDebt = oldestDueDate ? new Date(`${oldestDueDate}T00:00:00-03:00`).getTime() : 0;
  return (
    <ol className="relative space-y-5 border-l border-rime pl-6">
      {items.map((it, i) => {
        const Icon = ICON[it.kind];
        const old = new Date(it.createdAt).getTime() < startOfDebt;
        const showDivider = old && (i === 0 || new Date(items[i - 1].createdAt).getTime() >= startOfDebt);
        return (
          <li key={it.id} className={cn(old && "opacity-70")}>
            {showDivider && <p className="-ml-6 mb-4 border-t border-rime pt-3 pl-6 text-xs text-steel">Cobranças de dívidas anteriores, já quitadas</p>}
            <span className="absolute -left-3 grid size-6 place-items-center rounded-full bg-night ring-1 ring-rime">
              <Icon className="size-3.5 text-frost" aria-hidden />
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-medium text-silver">
                {it.kind === "whatsapp"
                  ? "Mensagem enviada pelo WhatsApp"
                  : it.kind === "promessa"
                    ? `Prometeu pagar em ${formatDate(it.promisedDate)}`
                    : "Anotação"}
              </p>
              {it.kind === "whatsapp" && isCollectionStage(it.stage) && <StageBadge stage={it.stage} />}
            </div>
            <p className="mt-0.5 text-xs text-steel">
              {formatDateTime(it.createdAt)}
              {it.by ? `, por ${it.by}` : ""}
              {it.kind === "whatsapp" && it.amount != null
                ? `. ${it.receivableCount === 1 ? "1 conta" : `${it.receivableCount} contas`}, ${formatBRL(it.amount)}`
                : ""}
            </p>
            {it.note && <p className="mt-1.5 text-sm text-silver/90">{it.note}</p>}
            {it.message && (
              <details className="mt-1.5">
                <summary className="cursor-pointer text-xs text-ice hover:text-frost">Ver mensagem</summary>
                <p className="mt-2 whitespace-pre-wrap break-words rounded-lg bg-abyss/40 p-3 text-xs leading-relaxed text-silver/90 ring-1 ring-rime">
                  {it.message}
                </p>
              </details>
            )}
          </li>
        );
      })}
    </ol>
  );
}
