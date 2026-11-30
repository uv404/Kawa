import { useAtom } from "@effect/atom-react";
import { T } from "gt-react";
import { useState } from "react";

import { usePrimaryEnvironmentId } from "~/state/environments";
import { pluginEnvironment } from "~/state/plugins";
import { useAtomCommand } from "~/state/use-atom-command";

import {
  AlertDialog,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { forgetPluginCrash, pluginCrashOfferAtom } from "./pluginCrashGuard";

/** After a start that froze or crashed with plugin views open, offers safe mode before any view loads. */
export function PluginCrashOfferDialogHost() {
  const [waiting, setWaiting] = useAtom(pluginCrashOfferAtom);
  const environmentId = usePrimaryEnvironmentId();
  const setSafeMode = useAtomCommand(pluginEnvironment.setSafeMode, {
    label: "turn on plugin safe mode",
  });
  const [answered, setAnswered] = useState(false);
  const startNormally = () => {
    forgetPluginCrash();
    setAnswered(true);
    setWaiting(false);
  };
  const startSafely = async () => {
    forgetPluginCrash();
    setAnswered(true);
    if (environmentId === null) return;
    const result = await setSafeMode({ environmentId, input: { enabled: true } });
    // Views stay held until safe mode is turned off in the Plugins tab.
    if (result._tag !== "Success") setWaiting(false);
  };
  return (
    <AlertDialog
      open={waiting && !answered && environmentId !== null}
      onOpenChange={(open) => {
        if (!open) startNormally();
      }}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>
            <T>Start in safe mode?</T>
          </AlertDialogTitle>
          <AlertDialogDescription>
            <T>
              The app did not close normally last time while plugin views were open. Safe mode turns
              every plugin off until you turn it off in Settings, Plugins.
            </T>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <Button variant="outline" onClick={startNormally}>
            <T>Start normally</T>
          </Button>
          <Button onClick={() => void startSafely()}>
            <T>Use safe mode</T>
          </Button>
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
