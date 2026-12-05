import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { useGT } from "gt-react";

import {
  brandChoiceAtom,
  brandOptionsAtom,
  bundledBrandMissingAtom,
  setBrandChoice,
  useActiveBrand,
} from "../../brand";
import { DEFAULT_BRAND_CHOICE, DEFAULT_INSTALLED_BRAND_PLUGIN_ID } from "../../brand.logic";
import { APP_BASE_NAME } from "../../branding";
import { pluginEnvironment } from "../../state/plugins";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SettingResetButton, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

const NO_PERMISSION = Atom.make(false);

/** Picks this device's brand beside the theme library; only shown once a brand plugin is on. */
export function BrandSettingsSection() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const options = useAtomValue(brandOptionsAtom);
  const choice = useAtomValue(brandChoiceAtom);
  const active = useActiveBrand();
  const missing = useAtomValue(bundledBrandMissingAtom);
  const environmentId = useAtomValue(localEnvironmentIdAtom);
  const canRestore = useAtomValue(
    environmentId === null
      ? NO_PERMISSION
      : pluginEnvironment.restoreBundled.permissionAtom(environmentId),
  );
  const restore = useAtomCommand(pluginEnvironment.restoreBundled, {
    label: "restore the Kawa brand plugin",
  });
  if (options.length === 0 && !missing) return null;
  const value = active?.pluginId ?? DEFAULT_BRAND_CHOICE;
  const label = (id: string) =>
    options.find((option) => option.pluginId === id)?.brand.name ?? APP_BASE_NAME;
  return (
    <SettingsSection id="brand" title={gt`Brand`}>
      <SettingsRow
        {...searchableSetting("brand")}
        devicePreference
        description={gt`The app's name, logo, fonts and default theme on this device.`}
        resetAction={
          choice === null ? null : (
            <SettingResetButton
              ariaLabel={gt`Reset brand to default`}
              onClick={() => setBrandChoice(null)}
            />
          )
        }
        control={
          <Select
            value={value}
            onValueChange={(next) => {
              if (typeof next === "string") setBrandChoice(next);
            }}
          >
            <SelectTrigger size="sm" className="w-full sm:w-40" aria-label={gt`Brand`}>
              <SelectValue>{label(value)}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              <SelectItem hideIndicator value={DEFAULT_BRAND_CHOICE}>
                {APP_BASE_NAME}
              </SelectItem>
              {options.map((option) => (
                <SelectItem hideIndicator key={option.pluginId} value={option.pluginId}>
                  {option.brand.name}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />
      {missing && environmentId !== null && canRestore ? (
        <SettingsRow
          // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
          title="Kawa"
          description={gt`Kawa ships with Tonicode. Put the plugin back after deleting it.`}
          control={
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                void restore({
                  environmentId,
                  input: { pluginId: DEFAULT_INSTALLED_BRAND_PLUGIN_ID },
                })
              }
            >
              {gt({ context: "verb, puts a deleted plugin back" })`Restore`}
            </Button>
          }
        />
      ) : null}
    </SettingsSection>
  );
}
