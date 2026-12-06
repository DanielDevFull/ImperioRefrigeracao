"use client";

import { createContext, useContext, useMemo, useState } from "react";
import Link from "next/link";
import { CalendarCheck, History, MessageCircle, MoreHorizontal, NotebookPen, UserRound, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import type { CollectionConfig, CollectionRow } from "../_lib/types";
import { ContactDialog, type ContactMode } from "./contact-dialog";
import { HistoryDialog } from "./history-dialog";
import { MessageSheet } from "./message-sheet";

type Kind = "message" | "promessa" | "anotacao" | "history";
type Ctx = { open: (row: CollectionRow, kind: Kind) => void };

const CollectionContext = createContext<Ctx | null>(null);

/**
 * Mantém o painel da mensagem e os diálogos fora das linhas: depois de registrar a cobrança,
 * o cliente muda de aba na fila, mas o painel continua montado até fechar.
 */
export function CollectionProvider({ config, children }: { config: CollectionConfig; children: React.ReactNode }) {
  const [row, setRow] = useState<CollectionRow | null>(null);
  const [kind, setKind] = useState<Kind | null>(null);
  const value = useMemo<Ctx>(
    () => ({
      open: (r, k) => {
        setRow(r);
        setKind(k);
      },
    }),
    [],
  );
  const close = (v: boolean) => !v && setKind(null);

  return (
    <CollectionContext.Provider value={value}>
      {children}
      {row && (
        <>
          <MessageSheet row={row} config={config} open={kind === "message"} onOpenChange={close} />
          <ContactDialog
            row={row}
            mode={(kind === "anotacao" ? "anotacao" : "promessa") satisfies ContactMode}
            today={config.today}
            open={kind === "promessa" || kind === "anotacao"}
            onOpenChange={close}
          />
          <HistoryDialog row={row} open={kind === "history"} onOpenChange={close} />
        </>
      )}
    </CollectionContext.Provider>
  );
}

function useCollection() {
  const ctx = useContext(CollectionContext);
  if (!ctx) throw new Error("useCollection precisa de CollectionProvider");
  return ctx;
}

/** Botão principal (cobrar no WhatsApp) e o menu com promessa, anotação e histórico. */
export function CollectionActions({ row, className }: { row: CollectionRow; className?: string }) {
  const { open } = useCollection();
  const charge = row.state.status === "cobrar";
  return (
    <div className={cn("flex items-center gap-1", className)}>
      <Button size="sm" variant={charge ? "default" : "outline"} onClick={() => open(row, "message")} className="max-sm:flex-1">
        <MessageCircle />
        {charge ? "Cobrar no WhatsApp" : "Cobrar de novo"}
      </Button>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button size="icon-sm" variant="ghost" aria-label={`Mais ações para ${row.customer.tradeName || row.customer.name}`} className="text-steel">
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuItem onSelect={() => open(row, "promessa")}>
            <CalendarCheck />
            Registrar promessa de pagamento
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => open(row, "anotacao")}>
            <NotebookPen />
            Anotar contato
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => open(row, "history")}>
            <History />
            Ver histórico de cobrança
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <Link href={`/admin/financeiro/receber?status=vencido&q=${encodeURIComponent(row.customer.name)}`}>
              <Wallet />
              Confirmar um pagamento
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href={`/admin/clientes/${row.customer.id}?tab=financeiro`}>
              <UserRound />
              Abrir ficha do cliente
            </Link>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
