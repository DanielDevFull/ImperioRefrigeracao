"use client";

import { useActionState, useState } from "react";
import { DateField } from "@/components/system/fields";
import { Field, useActionToast } from "@/components/system/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { initialActionState } from "@/lib/action";
import { addDays } from "@/lib/dates";
import { formatBRL } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ActionForm, FormSubmit } from "../../_components/action-form";
import { registerCollectionContact } from "../actions";
import type { CollectionRow } from "../_lib/types";

export type ContactMode = "promessa" | "anotacao";

/** Registra a promessa de pagamento ou uma anotação (ligação, conversa) sobre a cobrança. */
export function ContactDialog({
  row,
  mode,
  today,
  open,
  onOpenChange,
}: {
  row: CollectionRow;
  mode: ContactMode;
  today: string;
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {open && <ContactForm key={`${row.customer.id}-${mode}`} row={row} initialMode={mode} today={today} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function ContactForm({ row, initialMode, today, onDone }: { row: CollectionRow; initialMode: ContactMode; today: string; onDone: () => void }) {
  const [state, action, pending] = useActionState(registerCollectionContact, initialActionState);
  const [mode, setMode] = useState<ContactMode>(initialMode);
  const [date, setDate] = useState(addDays(today, 3));
  useActionToast(state, { onSuccess: onDone });
  const fe = state.fieldErrors ?? {};

  return (
    <ActionForm action={action} pending={pending} className="grid gap-5">
      <input type="hidden" name="customerId" value={row.customer.id} />
      <input type="hidden" name="kind" value={mode} />
      <DialogHeader>
        <DialogTitle className="text-xl font-semibold text-silver">{mode === "promessa" ? "Promessa de pagamento" : "Anotar contato"}</DialogTitle>
        <DialogDescription>
          <span className="text-silver">{row.customer.tradeName || row.customer.name}</span> deve {formatBRL(row.debt.total)} hoje.
        </DialogDescription>
      </DialogHeader>

      <div className="grid grid-cols-2 gap-1 rounded-xl bg-night/60 p-1 ring-1 ring-rime" role="tablist" aria-label="Tipo de registro">
        {(
          [
            ["promessa", "Promessa de pagamento"],
            ["anotacao", "Anotação"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={mode === value}
            onClick={() => setMode(value)}
            className={cn(
              "rounded-lg px-3 py-1.5 text-sm transition-colors",
              mode === value ? "bg-ice/15 text-silver ring-1 ring-ice/30" : "text-steel hover:text-silver",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {mode === "promessa" && (
        <Field
          label="Data prometida"
          htmlFor="promisedDate"
          error={fe.promisedDate}
          hint="Até essa data o cliente sai da fila. Se não pagar, volta como promessa não cumprida."
          required
        >
          <DateField id="promisedDate" name="promisedDate" value={date} onChange={(e) => setDate(e.target.value)} min={today} max={addDays(today, 90)} aria-invalid={fe.promisedDate ? true : undefined} />
        </Field>
      )}

      <Field label={mode === "promessa" ? "Observação" : "O que foi conversado"} htmlFor="note" error={fe.note} required={mode === "anotacao"}>
        <Textarea
          id="note"
          name="note"
          rows={3}
          maxLength={500}
          placeholder={mode === "promessa" ? "Ex.: vai pagar por Pix depois de receber o salário" : "Ex.: liguei e falei com a Marina; pediu o boleto por e-mail"}
          aria-invalid={fe.note ? true : undefined}
        />
      </Field>

      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline">
            Voltar
          </Button>
        </DialogClose>
        <FormSubmit>{mode === "promessa" ? "Registrar promessa" : "Salvar anotação"}</FormSubmit>
      </DialogFooter>
    </ActionForm>
  );
}
