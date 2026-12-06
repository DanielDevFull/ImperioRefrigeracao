import { ToneBadge } from "@/components/system/tone-badge";
import { STAGE_INFO, type CollectionStage } from "@/server/core/collections";

/** Rótulo curto do estágio da régua de cobrança. */
export function StageBadge({ stage, className }: { stage: CollectionStage; className?: string }) {
  const info = STAGE_INFO[stage];
  return (
    <ToneBadge tone={info.tone} className={className}>
      {info.label}
    </ToneBadge>
  );
}
