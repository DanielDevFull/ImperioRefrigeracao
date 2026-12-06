"use client";

import Link from "next/link";
import { MessageCircle, Printer, RefreshCcw } from "lucide-react";
import { ConfirmAction } from "@/components/system/confirm-action";
import { Button } from "@/components/ui/button";
import { generateReportAction } from "../actions";

/** Compartilhar no WhatsApp, imprimir e refazer o resumo. */
export function ReportActions({ period, shareText, monthLabel }: { period: string; shareText: string; monthLabel: string }) {
  return (
    <>
      <ConfirmAction
        action={generateReportAction.bind(null, period)}
        title={`Refazer o resumo de ${monthLabel}?`}
        description="Os números são recalculados com os lançamentos de agora (pagamentos confirmados depois do fechamento entram). O resumo atual é substituído."
        confirmLabel="Refazer resumo"
        variant="ghost"
        className="text-steel hover:text-frost"
      >
        <RefreshCcw />
        Refazer
      </ConfirmAction>
      <Button asChild variant="outline">
        <Link href={`/admin/financeiro/resumos/${period}/imprimir`}>
          <Printer />
          Imprimir ou PDF
        </Link>
      </Button>
      <Button asChild>
        <a href={`https://wa.me/?text=${encodeURIComponent(shareText)}`} target="_blank" rel="noopener noreferrer">
          <MessageCircle />
          Enviar no WhatsApp
        </a>
      </Button>
    </>
  );
}
