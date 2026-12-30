import type { LimitWindow } from "../../../bridge/src/limits.ts";
import type { ModelOption, ModelSettings } from "../../../bridge/src/provider.ts";
import { LimitsDisplay } from "./LimitsDisplay.tsx";
import { PickerMenu } from "./PickerMenu.tsx";

interface Props {
  models: ModelOption[];
  limits: LimitWindow[];
  settings: ModelSettings;
  onChange: (settings: ModelSettings) => void;
}

// An unknown level from a newer CLI is shown as it is
const EFFORT_LABELS: Record<string, string> = {
  low: "Low effort",
  medium: "Medium effort",
  high: "High effort",
  xhigh: "Extra high effort",
  max: "Max effort",
};
const effortLabel = (effort: string) => EFFORT_LABELS[effort] ?? `${effort} effort`;
const DEFAULT_EFFORT = { id: "default", label: "Default effort" };

/** Applies to the next message. Hidden until the AI has told which models it offers. */
export function ModelSettingsBar({ models, limits, settings, onChange }: Props) {
  const model = models.find((option) => (settings.model ? option.id === settings.model : option.isDefault));
  if (models.length === 0 && limits.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-1 px-3 pt-1.5">
      {models.length > 0 && (
        <PickerMenu
          name="Model"
          current={model?.label ?? settings.model ?? "Default model"}
          value={model?.id ?? ""}
          options={models}
          onChange={(id) => {
            // Keep the effort if the new model has that level too
            const efforts = models.find((option) => option.id === id)!.efforts;
            const effort = settings.effort && efforts.includes(settings.effort) ? settings.effort : undefined;
            onChange({ model: id, effort });
          }}
        />
      )}
      {model && model.efforts.length > 0 && (
        <PickerMenu
          name="Effort"
          current={settings.effort ? effortLabel(settings.effort) : DEFAULT_EFFORT.label}
          value={settings.effort ?? DEFAULT_EFFORT.id}
          options={[DEFAULT_EFFORT, ...model.efforts.map((id) => ({ id, label: effortLabel(id) }))]}
          onChange={(id) => onChange({ model: settings.model, effort: id === DEFAULT_EFFORT.id ? undefined : id })}
        />
      )}
      <LimitsDisplay windows={limits} />
    </div>
  );
}
