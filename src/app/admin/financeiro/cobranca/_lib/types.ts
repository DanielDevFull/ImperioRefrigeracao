import type { CollectionStage, LateRules } from "@/server/core/collections";
import type { CollectionRow } from "@/server/collections";

/** O que os componentes da central de cobrança precisam para montar a mensagem no navegador. */
export type CollectionConfig = {
  today: string;
  companyName: string;
  rules: LateRules;
  templates: Record<CollectionStage, string>;
  pix: { key: string; merchantName: string; merchantCity: string } | null;
  /** Link do portal (só entra na mensagem de quem tem acesso) */
  portalUrl: string | null;
};

export type { CollectionRow };
