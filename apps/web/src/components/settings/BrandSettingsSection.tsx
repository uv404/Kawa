import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react";

import { brandChoiceAtom, brandOptionsAtom, setBrandChoice, useActiveBrand } from "../../brand";
import { DEFAULT_BRAND_CHOICE } from "../../brand.logic";
import { APP_BASE_NAME } from "../../branding";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SettingResetButton, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

/** Picks this device's brand beside the theme library; only shown once a brand plugin is on. */
export function BrandSettingsSection() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const options = useAtomValue(brandOptionsAtom);
  const choice = useAtomValue(brandChoiceAtom);
  const active = useActiveBrand();
  if (options.length === 0) return null;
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
    </SettingsSection>
  );
}
