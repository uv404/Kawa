import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, PluginInfo, PluginSetting } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import { PluginViewPanel } from "../plugins/PluginViewPanel";
import { pluginEnvironment } from "../../state/plugins";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { SettingsRow, SettingsSection } from "./settingsLayout";

/** A plugin's own section: the fields it declares in `settings`, then its `settingsView`. */
export function PluginSettingsSection({
  environmentId,
  plugin,
}: {
  readonly environmentId: EnvironmentId;
  readonly plugin: PluginInfo;
}) {
  const manifest = plugin.manifest;
  const settings = useEnvironmentQuery(
    pluginEnvironment.settings({ environmentId, input: { pluginId: plugin.id } }),
  );
  const canSave = useAtomValue(pluginEnvironment.setSetting.permissionAtom(environmentId));
  const setSetting = useAtomCommand(pluginEnvironment.setSetting, { label: "save plugin setting" });
  if (manifest === undefined) return null;
  const save = async (key: string, value: unknown) => {
    const result = await setSetting({ environmentId, input: { pluginId: plugin.id, key, value } });
    settings.refresh();
    return result._tag === "Success";
  };
  return (
    <SettingsSection title={manifest.name} data-plugin-settings={plugin.id}>
      {settings.data === null
        ? null
        : (manifest.settings ?? []).map((setting) => (
            <SettingsRow
              key={setting.key}
              title={setting.title}
              description={setting.description}
              control={
                <PluginSettingControl
                  setting={setting}
                  value={settings.data?.[setting.key]}
                  disabled={!canSave}
                  onSave={(value) => save(setting.key, value)}
                />
              }
            />
          ))}
      {manifest.settingsView === undefined ? null : (
        <div className="flex min-h-12 flex-col">
          <PluginViewPanel
            environmentId={environmentId}
            pluginId={plugin.id}
            viewId={manifest.settingsView}
            shown
          />
        </div>
      )}
    </SettingsSection>
  );
}

function PluginSettingControl({
  setting,
  value,
  disabled,
  onSave,
}: {
  readonly setting: PluginSetting;
  readonly value: unknown;
  readonly disabled: boolean;
  readonly onSave: (value: unknown) => Promise<boolean>;
}) {
  const gt = useGT();
  const [saving, setSaving] = useState(false);
  const save = async (next: unknown) => {
    setSaving(true);
    await onSave(next);
    setSaving(false);
  };
  if (setting.type === "boolean") {
    return (
      <Switch
        checked={value === true}
        disabled={disabled || saving}
        onCheckedChange={(checked) => void save(checked)}
        aria-label={setting.title}
      />
    );
  }
  if (setting.type === "select") {
    return (
      <Select
        value={typeof value === "string" ? value : null}
        disabled={disabled || saving}
        onValueChange={(next) => {
          if (typeof next === "string") void save(next);
        }}
      >
        <SelectTrigger size="sm" className="w-full sm:w-56" aria-label={setting.title}>
          <SelectValue placeholder={gt("Choose…")} />
        </SelectTrigger>
        <SelectPopup align="end" alignItemWithTrigger={false}>
          {(setting.options ?? []).map((option) => (
            <SelectItem key={option} hideIndicator value={option}>
              {option}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    );
  }
  const shown = value === null || value === undefined ? "" : String(value);
  return (
    <Input
      // A saved value from elsewhere replaces what is typed here.
      key={shown}
      size="sm"
      className="w-full sm:w-56"
      type={setting.type === "number" ? "number" : "text"}
      defaultValue={shown}
      disabled={disabled || saving}
      aria-label={setting.title}
      onBlur={(event) => {
        const text = event.currentTarget.value;
        if (text === shown) return;
        void save(setting.type === "number" ? Number(text) : text);
      }}
    />
  );
}
