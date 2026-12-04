import type { ModelOption, ModelSettings } from "../../../bridge/src/provider.ts";
import { PickerMenu } from "./PickerMenu.tsx";

interface Props {
  models: ModelOption[];
  settings: ModelSettings;
  onChange: (settings: ModelSettings) => void;
}

/** Applies to the next message. Hidden until the AI has told which models it offers. */
export function ModelSettingsBar({ models, settings, onChange }: Props) {
  const model = models.find((option) => (settings.model ? option.id === settings.model : option.isDefault));
  if (models.length === 0) return null;

  return (
    <div className="flex gap-1 px-3 pt-1.5">
      <PickerMenu
        name="Model"
        current={model?.label ?? settings.model ?? "Default model"}
        value={model?.id ?? ""}
        options={models}
        onChange={(id) => onChange({ model: id })}
      />
    </div>
  );
}
