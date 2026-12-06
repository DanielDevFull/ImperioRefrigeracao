import { Table, TableBody, TableCell, TableRow } from "@/components/ui/table";
import { formatBRL, formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";

type Line = { id?: string | null; name: string; total: number };

/** DRE simplificado (regime de caixa): receitas e despesas por categoria e o resultado. */
export function Dre({
  revenue,
  expense,
  received,
  paid,
}: {
  revenue: Line[];
  expense: Line[];
  received: number;
  paid: number;
}) {
  const share = (v: number) => (received > 0 ? formatPercent(v / received) : "—");
  const result = received - paid;
  return (
    <Table>
      <TableBody>
        <SectionRow label="Receitas" />
        {revenue.length === 0 && (
          <TableRow className="border-rime hover:bg-transparent">
            <TableCell colSpan={3} className="pl-8 pr-5 text-sm text-steel">
              Nenhum recebimento confirmado no mês.
            </TableCell>
          </TableRow>
        )}
        {revenue.map((r) => (
          <LineRow key={r.id ?? r.name} label={r.name} value={r.total} share={share(r.total)} />
        ))}
        <TotalRow label="Total de receitas" value={received} share={received > 0 ? "100%" : "—"} />
        <SectionRow label="Despesas" />
        {expense.length === 0 && (
          <TableRow className="border-rime hover:bg-transparent">
            <TableCell colSpan={3} className="pl-8 pr-5 text-sm text-steel">
              Nenhuma despesa paga no mês.
            </TableCell>
          </TableRow>
        )}
        {expense.map((e) => (
          <LineRow key={e.id ?? e.name} label={e.name} value={-e.total} share={share(e.total)} />
        ))}
        <TotalRow label="Total de despesas" value={-paid} share={share(paid)} />
        <TableRow className="border-0 bg-ice/[0.05] hover:bg-ice/[0.05]">
          <TableCell className="py-3.5 pl-5 text-sm font-semibold text-silver">Resultado do mês</TableCell>
          <TableCell
            className={cn(
              "py-3.5 text-right text-base font-semibold tabular-nums max-sm:pr-5",
              result < 0 ? "text-gauge-red" : "text-mint",
            )}
          >
            {formatBRL(result)}
          </TableCell>
          <TableCell className="hidden w-20 py-3.5 pr-5 text-right text-xs tabular-nums text-steel sm:table-cell">{share(result)}</TableCell>
        </TableRow>
      </TableBody>
    </Table>
  );
}

function SectionRow({ label }: { label: string }) {
  return (
    <TableRow className="border-rime hover:bg-transparent">
      <TableCell colSpan={2} className="pl-5 pt-4 text-xs font-medium text-steel max-sm:pr-5">
        {label}
      </TableCell>
      <TableCell className="hidden w-20 pr-5 pt-4 text-right text-xs text-steel sm:table-cell">% receita</TableCell>
    </TableRow>
  );
}

function LineRow({ label, value, share }: { label: string; value: number; share: string }) {
  return (
    <TableRow className="border-rime/60">
      <TableCell className="pl-8 text-sm text-silver/90">{label}</TableCell>
      <TableCell className={cn("text-right text-sm tabular-nums max-sm:pr-5", value < 0 ? "text-silver/90" : "text-silver")}>
        {formatBRL(value)}
      </TableCell>
      <TableCell className="hidden w-20 pr-5 text-right text-xs tabular-nums text-steel sm:table-cell">{share}</TableCell>
    </TableRow>
  );
}

function TotalRow({ label, value, share }: { label: string; value: number; share: string }) {
  return (
    <TableRow className="border-rime hover:bg-transparent">
      <TableCell className="pl-5 text-sm font-medium text-silver">{label}</TableCell>
      <TableCell className="text-right text-sm font-medium tabular-nums text-silver max-sm:pr-5">{formatBRL(value)}</TableCell>
      <TableCell className="hidden w-20 pr-5 text-right text-xs tabular-nums text-steel sm:table-cell">{share}</TableCell>
    </TableRow>
  );
}
