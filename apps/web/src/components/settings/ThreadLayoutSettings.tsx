import { T, useGT } from "gt-react";
import { useThreadGrid, setThreadLayout, updateThreadGrid } from "../../threadGridStore";
import { INITIAL_THREAD_GRID } from "../../threadGrid.logic";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SettingsRow, SettingsSection } from "./settingsLayout";

export function ThreadLayoutSettings() {
  const [state] = useThreadGrid();
  const gt = useGT();
  return (
    <SettingsSection id="thread-layout" title={gt`Thread layout`}>
      <SettingsRow
        title={gt`Layout`}
        description={gt`Choose one chat or four independent chat panes on this device.`}
        devicePreference
        control={
          <Select
            value={state.mode}
            onValueChange={(value) => {
              if (value === "classic" || value === "grid") setThreadLayout(value);
            }}
          >
            <SelectTrigger aria-label={gt`Thread layout`}>
              <SelectValue>
                {state.mode === "grid" ? gt`Four-thread grid` : gt`Classic`}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup>
              <SelectItem value="classic">
                <T>Classic</T>
              </SelectItem>
              <SelectItem value="grid">
                <T>Four-thread grid</T>
              </SelectItem>
            </SelectPopup>
          </Select>
        }
      />
      <SettingsRow
        title={gt`Reset grid`}
        description={gt`Clear saved pane assignments and seed again from recent threads.`}
        control={
          <Button
            size="sm"
            variant="outline"
            onClick={() => updateThreadGrid(() => ({ ...INITIAL_THREAD_GRID, mode: state.mode }))}
          >
            <T>Reset grid</T>
          </Button>
        }
      />
    </SettingsSection>
  );
}
