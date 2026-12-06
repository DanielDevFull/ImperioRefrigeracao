import { describe, expect, it } from "vitest";
import {
  DEFAULT_TEMPLATES,
  agingOf,
  buildCollectionMessage,
  collectionStage,
  collectionTxid,
  currentEpisode,
  customerGreeting,
  queueOrder,
  queueState,
  renderTemplate,
  summarizeDebt,
} from "../collections";

const rules = { finePercent: 2, interestMonthlyPercent: 1 };
/** O Intl separa "R$" do número com espaço não separável. */
const plain = (s: string) => s.replace(/\u00a0/g, " ");

describe("collectionStage", () => {
  it("segue os dias de atraso da conta mais antiga", () => {
    expect(collectionStage(1)).toBe("lembrete");
    expect(collectionStage(7)).toBe("lembrete");
    expect(collectionStage(8)).toBe("cobranca");
    expect(collectionStage(30)).toBe("cobranca");
    expect(collectionStage(31)).toBe("aviso_final");
  });
});

describe("summarizeDebt", () => {
  it("soma original e valor de hoje e ordena da conta mais antiga para a mais nova", () => {
    const d = summarizeDebt(
      [
        { id: "b", description: "Mensalidade novembro", dueDate: "2026-11-10", amount: 300 },
        { id: "a", description: "Mensalidade outubro", dueDate: "2026-10-10", amount: 300 },
      ],
      "2026-11-25",
      rules,
    );
    expect(d.invoices.map((i) => i.id)).toEqual(["a", "b"]);
    // outubro: 46 dias → multa 6 + juros 300 × 1%/30 × 46 = 4,60; novembro: 15 dias → 6 + 1,50
    expect(d.invoices[0].total).toBe(310.6);
    expect(d.invoices[1].total).toBe(307.5);
    expect(d.original).toBe(600);
    expect(d.total).toBe(618.1);
    expect(d.fees).toBe(18.1);
    expect(d.maxDaysOverdue).toBe(46);
    expect(d.oldestDueDate).toBe("2026-10-10");
    expect(d.stage).toBe("aviso_final");
  });
});

describe("agingOf", () => {
  it("distribui por faixa, mantendo as faixas vazias", () => {
    const a = agingOf([
      { daysOverdue: 3, amount: 100 },
      { daysOverdue: 7, amount: 50 },
      { daysOverdue: 20, amount: 200 },
      { daysOverdue: 120, amount: 80 },
      { daysOverdue: 0, amount: 999 },
    ]);
    expect(a.map((b) => [b.key, b.amount, b.count])).toEqual([
      ["ate7", 150, 2],
      ["ate30", 200, 1],
      ["ate60", 0, 0],
      ["ate90", 0, 0],
      ["mais90", 80, 1],
    ]);
  });
});

describe("queueState", () => {
  const base = { oldestDueDate: "2026-11-10", today: "2026-11-20", cooldownDays: 3 };

  it("nunca cobrado: cobrar agora", () => {
    expect(queueState({ ...base, contacts: [] })).toEqual({ status: "cobrar", reason: "nunca", lastContactOn: null, brokenPromise: null });
  });

  it("ignora contatos de uma dívida anterior (antes do vencimento mais antigo em aberto)", () => {
    const contacts = [{ kind: "whatsapp" as const, createdAt: "2026-10-15", promisedDate: null }];
    expect(currentEpisode(contacts, base.oldestDueDate)).toEqual([]);
    expect(queueState({ ...base, contacts }).status).toBe("cobrar");
  });

  it("cobrado há menos que o intervalo: aguardando retorno até o fim do intervalo", () => {
    const s = queueState({ ...base, contacts: [{ kind: "whatsapp", createdAt: "2026-11-18", promisedDate: null }] });
    expect(s).toEqual({ status: "aguardando", lastContactOn: "2026-11-18", until: "2026-11-21" });
  });

  it("passou o intervalo: volta para cobrar", () => {
    const s = queueState({ ...base, contacts: [{ kind: "whatsapp", createdAt: "2026-11-17", promisedDate: null }] });
    expect(s).toMatchObject({ status: "cobrar", reason: "prazo", lastContactOn: "2026-11-17" });
  });

  it("promessa ainda válida tira o cliente da fila", () => {
    const s = queueState({
      ...base,
      contacts: [
        { kind: "whatsapp", createdAt: "2026-11-12", promisedDate: null },
        { kind: "promessa", createdAt: "2026-11-13", promisedDate: "2026-11-22" },
      ],
    });
    expect(s).toEqual({ status: "promessa", promisedDate: "2026-11-22", lastContactOn: "2026-11-13" });
  });

  it("promessa vencida sem cobrança depois dela: promessa quebrada, mesmo dentro do intervalo", () => {
    const s = queueState({
      ...base,
      contacts: [
        { kind: "whatsapp", createdAt: "2026-11-18", promisedDate: null },
        { kind: "promessa", createdAt: "2026-11-18", promisedDate: "2026-11-19" },
      ],
    });
    expect(s).toMatchObject({ status: "cobrar", reason: "promessa_quebrada", brokenPromise: "2026-11-19" });
  });

  it("promessa vencida, mas já cobrado depois dela: segue o intervalo normal", () => {
    const s = queueState({
      ...base,
      contacts: [
        { kind: "promessa", createdAt: "2026-11-12", promisedDate: "2026-11-15" },
        { kind: "whatsapp", createdAt: "2026-11-19", promisedDate: null },
      ],
    });
    expect(s).toMatchObject({ status: "aguardando", until: "2026-11-22" });
  });

  it("ordena promessa quebrada primeiro, depois maior atraso", () => {
    const rows = [
      { id: "aguardando", state: queueState({ ...base, contacts: [{ kind: "whatsapp", createdAt: "2026-11-19", promisedDate: null }] }), debt: { maxDaysOverdue: 90, total: 1 } },
      { id: "velho", state: queueState({ ...base, contacts: [] }), debt: { maxDaysOverdue: 40, total: 10 } },
      { id: "novo", state: queueState({ ...base, contacts: [] }), debt: { maxDaysOverdue: 5, total: 900 } },
      {
        id: "quebrada",
        state: queueState({ ...base, contacts: [{ kind: "promessa", createdAt: "2026-11-12", promisedDate: "2026-11-14" }] }),
        debt: { maxDaysOverdue: 2, total: 5 },
      },
    ];
    expect(rows.sort(queueOrder).map((r) => r.id)).toEqual(["quebrada", "velho", "novo", "aguardando"]);
  });
});

describe("renderTemplate", () => {
  it("preenche os marcadores e remove linhas que ficaram vazias", () => {
    const t = "Olá, {cliente}!\n\n{pix}\n\n{portal}\n\nTotal: {valor_total}";
    expect(renderTemplate(t, { cliente: "Ana", pix: "", portal: "", valor_total: "R$ 10,00" })).toBe("Olá, Ana!\n\nTotal: R$ 10,00");
  });
  it("mantém marcadores desconhecidos para a pessoa perceber o erro", () => {
    expect(renderTemplate("Oi {nome}, {cliente}", { cliente: "Ana" })).toBe("Oi {nome}, Ana");
  });
});

describe("customerGreeting", () => {
  it("primeiro nome para pessoa física, nome fantasia para empresa", () => {
    expect(customerGreeting({ name: "Marina Souza Lima", personType: "pf" })).toBe("Marina");
    expect(customerGreeting({ name: "Padaria Bom Pão Ltda", tradeName: "Padaria Bom Pão", personType: "pj" })).toBe("Padaria Bom Pão");
    expect(customerGreeting({ name: "Clínica Sorriso ME", personType: null })).toBe("Clínica Sorriso ME");
  });
});

describe("buildCollectionMessage", () => {
  const debt = summarizeDebt([{ id: "a", description: "Mensalidade Plano Gelo — novembro de 2026", dueDate: "2026-11-10", amount: 250 }], "2026-11-13", rules);

  it("lembrete com Pix e portal", () => {
    const msg = plain(buildCollectionMessage({
      template: DEFAULT_TEMPLATES.lembrete,
      customer: { name: "Marina Souza", personType: "pf" },
      companyName: "Imperium Tec",
      debt,
      pixPayload: "000201PIX",
      portalUrl: "https://imperium.app/portal/mensalidades",
    }));
    expect(msg).toContain("Olá, Marina! Tudo bem? Aqui é da Imperium Tec.");
    expect(msg).toContain("• Mensalidade Plano Gelo — novembro de 2026: venceu em 10/11/2026, R$ 250,00 (R$ 255,25 hoje)");
    expect(msg).toContain("*R$ 255,25*");
    expect(msg).toContain("Pix copia e cola:\n000201PIX");
    expect(msg).toContain("https://imperium.app/portal/mensalidades");
  });

  it("sem Pix e sem portal, as linhas somem", () => {
    const msg = buildCollectionMessage({
      template: DEFAULT_TEMPLATES.cobranca,
      customer: { name: "Marina Souza", personType: "pf" },
      companyName: "Imperium Tec",
      debt,
    });
    expect(msg).not.toContain("Pix");
    expect(msg).not.toContain("portal");
    expect(msg).not.toMatch(/\n{3,}/);
  });
});

describe("collectionTxid", () => {
  it("uma conta usa o txid dela; várias, um txid do cliente no dia (até 25 caracteres)", () => {
    expect(collectionTxid(["0b7e5c4e-1111-2222-3333-444455556666"], "c", "2026-11-20")).toBe("IMP0B7E5C4E11112222333344");
    const many = collectionTxid(["a", "b"], "9f1c2d3e-aaaa-bbbb-cccc-ddddeeeeffff", "2026-11-20");
    expect(many).toBe("COB202611209F1C2D3EAAAABB");
    expect(many).toHaveLength(25);
  });
});
