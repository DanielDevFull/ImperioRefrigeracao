"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { FileChartColumn, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { SelectField } from "@/components/system/fields";
import { Field } from "@/components/system/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { formatCompetence } from "@/lib/format";
import { generateReportAction } from "../actions";

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Escolhe um mês encerrado e gera o resumo na hora (refaz se já existir). */
export function GenerateReportDialog({ months, existing }: { months: string[]; existing: string[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [period, setPeriod] = useState(months[0] ?? "");
  const [pending, start] = useTransition();
  const done = new Set(existing);

  function generate() {
    start(async () => {
      const r = await generateReportAction(period);
      if (!r.ok) {
        toast.error(r.error ?? "Não foi possível gerar o resumo.");
        return;
      }
      toast.success(r.message ?? "Resumo gerado");
      setOpen(false);
      router.push(`/admin/financeiro/resumos/${period}`);
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          <FileChartColumn />
          Gerar resumo
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-xl font-semibold text-silver">Gerar resumo do mês</DialogTitle>
          <DialogDescription>
            O resumo usa os lançamentos de agora. Se o mês já tiver resumo, ele é refeito com os números atualizados.
          </DialogDescription>
        </DialogHeader>
        <Field label="Mês" htmlFor="report-period">
          <SelectField id="report-period" value={period} onChange={(e) => setPeriod(e.target.value)}>
            {months.map((m) => (
              <option key={m} value={m}>
                {capitalize(formatCompetence(m))}
                {done.has(m) ? " (já gerado)" : ""}
              </option>
            ))}
          </SelectField>
        </Field>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Voltar</Button>
          </DialogClose>
          <Button onClick={generate} disabled={pending || !period}>
            {pending && <Loader2 className="animate-spin" />}
            {done.has(period) ? "Refazer resumo" : "Gerar resumo"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
