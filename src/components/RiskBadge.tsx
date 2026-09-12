import { useI18n } from "../lib/i18n";

export function RiskBadge({ risk }: { risk: string }) {
  const { t } = useI18n();
  const level =
    risk === "green" ? "green" : risk === "red" ? "red" : "yellow";
  return (
    <span className={"badge " + level} data-testid={`risk-${level}`}>
      {t("risk." + level)}
    </span>
  );
}
