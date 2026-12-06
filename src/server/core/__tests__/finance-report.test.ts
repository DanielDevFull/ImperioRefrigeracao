import { describe, expect, it } from "vitest";
import { buildHighlights, change, isMonthlyReportData, periodToClose, reportWhatsappText, type MonthlyReportData } from "../finance-report";

/** O Intl separa "R$" do número com espaço não separável. */
const plain = (s: string) => s.replace(/\u00a0/g, " ");
const plainAll = (h: MonthlyReportData["highlights"]) => h.map((x) => ({ ...x, text: plain(x.text) }));

function sample(over: Partial<Omit<MonthlyReportData, "highlights">> = {}): Omit<MonthlyReportData, "highlights"> {
  return {
    version: 1,
    period: "2026-11",
    generatedOn: "2026-12-05",
    cash: { received: 12000, paid: 8000, result: 4000, margin: 4000 / 12000, openingBalance: 20000, closingBalance: 24000 },
    previous: { period: "2026-10", received: 10000, paid: 7000, result: 3000, delinquencyRate: 0.04 },
    revenueByKind: [{ kind: "mensalidade", total: 10000 }],
    revenueByCategory: [{ name: "Mensalidades", total: 10000 }],
    expenseByCategory: [
      { name: "Folha", color: null, total: 4000 },
      { name: "Materiais", color: null, total: 2000 },
    ],
    billing: {
      billed: 10000,
      billedCount: 40,
      received: 9200,
      paidOnTime: 8000,
      paidOnTimeCount: 32,
      paidLate: 1200,
      paidLateCount: 5,
      open: 800,
      openCount: 3,
    },
    delinquency: {
      rate: 0.08,
      periodOverdue: 800,
      total: 1500,
      count: 6,
      customers: 4,
      aging: [],
      topDebtors: [{ customerId: "c1", name: "Padaria Bom Pão", amount: 700, daysOverdue: 45, invoices: 2 }],
    },
    recovered: { amount: 1200, count: 5 },
    recurring: { activeContracts: 38, mrr: 10500, newContracts: 2, newMrr: 600, endedContracts: 0, endedMrr: 0 },
    outlook: { period: "2026-12", toReceive: 9000, toReceiveCount: 30, toPay: 6000, toPayCount: 12 },
    ...over,
  };
}

describe("periodToClose", () => {
  it("fecha o mês anterior a partir do dia configurado", () => {
    expect(periodToClose("2026-12-04", 5)).toBeNull();
    expect(periodToClose("2026-12-05", 5)).toBe("2026-11");
    expect(periodToClose("2026-12-20", 5)).toBe("2026-11");
    expect(periodToClose("2027-01-05", 5)).toBe("2026-12");
  });
  it("limita o dia entre 1 e 28", () => {
    expect(periodToClose("2027-02-28", 31)).toBe("2027-01");
    expect(periodToClose("2027-03-01", 0)).toBe("2027-02");
  });
});

describe("change", () => {
  it("variação relativa, sem base devolve null", () => {
    expect(change(12000, 10000)).toBe(0.2);
    expect(change(9000, 10000)).toBe(-0.1);
    expect(change(100, 0)).toBeNull();
  });
});

describe("buildHighlights", () => {
  it("resultado, crescimento, inadimplência, pontualidade, maior devedor e contratos novos", () => {
    const h = plainAll(buildHighlights(sample()));
    expect(h.map((x) => x.tone)).toEqual(["mint", "mint", "brass", "mint", "red", "mint"]);
    expect(h[0].text).toBe("Resultado positivo de R$ 4.000,00, margem de 33,3%.");
    expect(h[1].text).toBe("Recebimentos 20% acima de outubro.");
    expect(h[2].text).toContain("Inadimplência de 8% sobre o que venceu no mês");
    expect(h[2].text).toContain("(em outubro, 4%)");
    expect(h[3].text).toBe("80% das contas foram pagas até o vencimento (32 de 40).");
    expect(h[4].text).toBe("Maior devedor: Padaria Bom Pão, R$ 700,00 em atraso há 45 dias.");
    expect(h).toHaveLength(6);
  });

  it("prejuízo e caixa do mês seguinte apertado viram alerta vermelho", () => {
    const h = plainAll(buildHighlights(
      sample({
        cash: { received: 5000, paid: 7000, result: -2000, margin: -0.4, openingBalance: 3000, closingBalance: 1000 },
        previous: { period: "2026-10", received: 5100, paid: 5000, result: 100, delinquencyRate: null },
        delinquency: { rate: null, periodOverdue: 0, total: 0, count: 0, customers: 0, aging: [], topDebtors: [] },
        billing: { ...sample().billing, billedCount: 0, paidOnTimeCount: 0 },
        recurring: { activeContracts: 10, mrr: 3000, newContracts: 0, newMrr: 0, endedContracts: 0, endedMrr: 0 },
        outlook: { period: "2026-12", toReceive: 3000, toReceiveCount: 10, toPay: 4500, toPayCount: 8 },
      }),
    ));
    expect(h[0]).toEqual({ tone: "red", text: "As despesas superaram as receitas em R$ 2.000,00." });
    expect(h.at(-1)).toEqual({ tone: "red", text: "Para dezembro, as contas a pagar em aberto superam as a receber em R$ 1.500,00." });
  });

  it("mês sem movimento", () => {
    const h = buildHighlights(sample({ cash: { received: 0, paid: 0, result: 0, margin: null, openingBalance: 0, closingBalance: 0 } }));
    expect(h[0]).toEqual({ tone: "ice", text: "Nenhum recebimento ou pagamento confirmado no mês." });
  });
});

describe("reportWhatsappText", () => {
  it("traz os números principais, os destaques e o link", () => {
    const base = sample();
    const text = plain(reportWhatsappText({ ...base, highlights: buildHighlights(base) }, "Imperium Tec", "https://x.app/admin/financeiro/resumos/2026-11"));
    expect(text).toContain("*Resumo financeiro de novembro de 2026*");
    expect(text).toContain("*Recebido:* R$ 12.000,00 (+20% sobre outubro)");
    expect(text).toContain("*Resultado:* R$ 4.000,00 (margem de 33,3%)");
    expect(text).toContain("*Em atraso no fim do mês:* R$ 1.500,00 (4 clientes)");
    expect(text).toContain("• Resultado positivo");
    expect(text.endsWith("Resumo completo: https://x.app/admin/financeiro/resumos/2026-11")).toBe(true);
  });
});

describe("isMonthlyReportData", () => {
  it("aceita só a versão conhecida", () => {
    expect(isMonthlyReportData({ ...sample(), highlights: [] })).toBe(true);
    expect(isMonthlyReportData({ version: 2, period: "2026-11" })).toBe(false);
    expect(isMonthlyReportData(null)).toBe(false);
  });
});
