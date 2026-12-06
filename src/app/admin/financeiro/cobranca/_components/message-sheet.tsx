"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { Check, Copy, Loader2, MessageCircle, RotateCcw, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { toneBg } from "@/components/system/tone-badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { formatBRL, formatDate, formatPhone, whatsappLink } from "@/lib/format";
import { buildPixPayload } from "@/lib/pix";
import { cn } from "@/lib/utils";
import {
  COLLECTION_STAGES,
  STAGE_INFO,
  buildCollectionMessage,
  collectionTxid,
  summarizeDebt,
  type CollectionStage,
} from "@/server/core/collections";
import { logCollectionMessage } from "../actions";
import type { CollectionConfig, CollectionRow } from "../_lib/types";

const days = (n: number) => (n === 1 ? "1 dia" : `${n} dias`);

/** Painel com as contas, o estágio da régua e a mensagem pronta para abrir no WhatsApp. */
export function MessageSheet({
  row,
  config,
  open,
  onOpenChange,
}: {
  row: CollectionRow;
  config: CollectionConfig;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full gap-0 border-rime bg-night p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl">
        {open && <MessageBody key={row.customer.id} row={row} config={config} onDone={() => onOpenChange(false)} />}
      </SheetContent>
    </Sheet>
  );
}

function MessageBody({ row, config, onDone }: { row: CollectionRow; config: CollectionConfig; onDone: () => void }) {
  const { customer } = row;
  const [selected, setSelected] = useState<Set<string>>(() => new Set(row.debt.invoices.map((i) => i.id)));
  const [chosenStage, setChosenStage] = useState<CollectionStage | null>(null);
  const [edited, setEdited] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, start] = useTransition();

  const debt = useMemo(
    () =>
      summarizeDebt(
        row.debt.invoices.filter((i) => selected.has(i.id)).map(({ id, description, dueDate, amount }) => ({ id, description, dueDate, amount })),
        config.today,
        config.rules,
      ),
    [row.debt.invoices, selected, config.today, config.rules],
  );
  const stage = chosenStage ?? debt.stage;
  const ids = debt.invoices.map((i) => i.id);

  const pixPayload = config.pix && debt.total > 0
    ? buildPixPayload({ ...config.pix, amount: debt.total, txid: collectionTxid(ids, customer.id, config.today) })
    : null;
  const generated = buildCollectionMessage({
    template: config.templates[stage],
    customer,
    companyName: config.companyName,
    debt,
    pixPayload,
    portalUrl: customer.hasPortal ? config.portalUrl : null,
  });
  const message = edited ?? generated;
  const phone = customer.whatsapp || customer.phone;
  const link = ids.length ? whatsappLink(phone, message) : null;

  function toggle(id: string, on: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
    setEdited(null);
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
      toast.success("Mensagem copiada", { description: "Cole no WhatsApp ou em outro aplicativo." });
    } catch {
      toast.error("Não foi possível copiar. Selecione o texto e copie manualmente.");
    }
  }

  function registerSent() {
    start(async () => {
      const r = await logCollectionMessage({ customerId: customer.id, stage, receivableIds: ids, message });
      if (r.ok) {
        toast.success("Cobrança registrada", { description: "O cliente sai da fila de hoje e volta se não pagar no prazo de espera." });
        onDone();
      } else toast.error(r.error ?? "Não foi possível registrar a cobrança.");
    });
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <SheetHeader className="border-b border-rime px-5 py-5 pr-12">
        <SheetTitle className="font-display text-silver-brushed text-xl font-semibold">Cobrar no WhatsApp</SheetTitle>
        <SheetDescription className="text-sm">
          <span className="text-silver">{customer.tradeName || customer.name}</span>
          {phone ? <span className="ml-2 tabular-nums">{formatPhone(phone)}</span> : null}
        </SheetDescription>
      </SheetHeader>

      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5">
        {/* Total */}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs text-steel">Total para pagar hoje</p>
            <p className="readout mt-0.5 text-3xl font-semibold text-silver">{formatBRL(debt.total)}</p>
            {debt.fees > 0 && (
              <p className="mt-0.5 text-xs text-steel">
                {formatBRL(debt.original)} originais e {formatBRL(debt.fees)} de multa e juros
              </p>
            )}
          </div>
          {debt.maxDaysOverdue > 0 && (
            <p className="text-sm text-gauge-red light:text-[color-mix(in_srgb,var(--gauge-red)_85%,var(--silver))]">
              Mais antiga vencida há {days(debt.maxDaysOverdue)}
            </p>
          )}
        </div>

        {row.inReview > 0 && (
          <p className="flex items-start gap-2 rounded-lg bg-notice-brass px-3 py-2 text-sm text-silver ring-1 ring-brass/25">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-brass" aria-hidden />
            {row.inReview === 1
              ? "Este cliente enviou 1 comprovante que ainda está em conferência. Ele não entra na cobrança."
              : `Este cliente enviou ${row.inReview} comprovantes que ainda estão em conferência. Eles não entram na cobrança.`}
          </p>
        )}

        {/* Contas */}
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-silver">Contas na mensagem</legend>
          <ul className="divide-y divide-rime overflow-hidden rounded-xl ring-1 ring-rime">
            {row.debt.invoices.map((inv) => {
              const on = selected.has(inv.id);
              return (
                <li key={inv.id}>
                  <label className={cn("flex cursor-pointer items-start gap-3 px-3.5 py-3 transition-colors hover:bg-ice/[0.04]", !on && "opacity-60")}>
                    <Checkbox checked={on} onCheckedChange={(v) => toggle(inv.id, v === true)} className="mt-0.5" aria-label={`Incluir ${inv.description}`} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm text-silver">{inv.description}</span>
                      <span className="mt-0.5 block text-xs text-steel">
                        Venceu em {formatDate(inv.dueDate)}, há {days(inv.daysOverdue)}
                      </span>
                    </span>
                    <span className="shrink-0 text-right tabular-nums">
                      <span className="block text-sm text-silver">{formatBRL(inv.total)}</span>
                      {inv.total > inv.amount && <span className="block text-xs text-steel">de {formatBRL(inv.amount)}</span>}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          {ids.length === 0 && <p className="mt-2 text-xs text-gauge-red">Marque ao menos uma conta para montar a mensagem.</p>}
        </fieldset>

        {/* Estágio */}
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-silver">Tom da mensagem</legend>
          <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Tom da mensagem">
            {COLLECTION_STAGES.map((st) => {
              const info = STAGE_INFO[st];
              const active = st === stage;
              return (
                <button
                  key={st}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => {
                    setChosenStage(st === debt.stage ? null : st);
                    setEdited(null);
                  }}
                  className={cn(
                    "rounded-xl px-3 py-2.5 text-left ring-1 transition-colors",
                    active ? "bg-ice/10 ring-ice/40" : "ring-rime hover:bg-ice/[0.04]",
                  )}
                >
                  <span className="flex items-center gap-2 text-sm font-medium text-silver">
                    <span className={cn("size-2 rounded-full", toneBg[info.tone])} aria-hidden />
                    {info.label}
                  </span>
                  <span className="mt-0.5 block text-xs text-steel">{st === debt.stage ? "Sugerido pelo atraso" : info.range}</span>
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-xs text-steel">{STAGE_INFO[stage].description}</p>
        </fieldset>

        {/* Mensagem */}
        <div>
          <div className="mb-2 flex items-center justify-between gap-3">
            <label htmlFor="collection-message" className="text-sm font-medium text-silver">
              Mensagem
            </label>
            {edited != null && (
              <Button type="button" variant="ghost" size="sm" className="h-7 text-steel" onClick={() => setEdited(null)}>
                <RotateCcw />
                Voltar ao modelo
              </Button>
            )}
          </div>
          <Textarea
            id="collection-message"
            value={message}
            onChange={(e) => setEdited(e.target.value)}
            className="max-h-[24rem] min-h-64 bg-abyss/40 text-sm leading-relaxed"
          />
          <p className="mt-1.5 text-xs text-steel">
            Ajuste o texto se quiser; ele é enviado como está. {config.pix ? "O Pix copia e cola já vai com o total de hoje." : (
              <>Cadastre a chave Pix em <Link href="/admin/configuracoes#pix" className="text-ice hover:text-frost">Configurações</Link> para incluir o Pix copia e cola.</>
            )}
          </p>
        </div>

        {!phone && (
          <p className="flex items-start gap-2 rounded-lg bg-notice-red px-3 py-2 text-sm text-silver ring-1 ring-gauge-red/25">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-gauge-red" aria-hidden />
            <span>
              Este cliente não tem WhatsApp nem telefone cadastrado.{" "}
              <Link href={`/admin/clientes/${customer.id}/editar`} className="font-medium text-ice hover:text-frost">
                Atualizar cadastro
              </Link>{" "}
              ou copie a mensagem para enviar por outro meio.
            </span>
          </p>
        )}
      </div>

      <SheetFooter className="mt-0 flex-row flex-wrap justify-end gap-2 border-t border-rime px-5 py-4">
        <Button type="button" variant="outline" onClick={copy} disabled={!ids.length}>
          {copied ? <Check /> : <Copy />}
          {copied ? "Copiada" : "Copiar mensagem"}
        </Button>
        {link ? (
          <Button asChild className="bg-mint text-abyss hover:bg-mint/90" disabled={pending}>
            <a href={link} target="_blank" rel="noopener noreferrer" onClick={registerSent}>
              {pending ? <Loader2 className="animate-spin" /> : <MessageCircle />}
              Abrir no WhatsApp
            </a>
          </Button>
        ) : (
          <Button type="button" disabled>
            <MessageCircle />
            Abrir no WhatsApp
          </Button>
        )}
      </SheetFooter>
    </div>
  );
}
