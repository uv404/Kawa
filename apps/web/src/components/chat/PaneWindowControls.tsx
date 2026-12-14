import { Maximize2Icon, Minimize2Icon, PlusIcon, XIcon } from "lucide-react";
import { useGT } from "gt-react";
import type { ReactNode } from "react";

import type { ChatPaneControls } from "../chatPaneControls";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipProvider, TooltipTrigger } from "../ui/tooltip";

/** The add, maximize and close buttons every workspace pane header ends with. */
export function PaneWindowControls({
  controls,
  children,
}: {
  controls: ChatPaneControls;
  children?: ReactNode;
}) {
  const gt = useGT();
  const maximizeLabel = controls.maximized ? gt`Restore pane` : gt`Maximize pane`;
  return (
    <TooltipProvider delay={350} closeDelay={100} timeout={400}>
      <Tooltip<string>>
        {({ payload }) => (
          <div
            className="flex h-full shrink-0 items-center gap-1 [-webkit-app-region:no-drag]"
            data-spatial-pane-controls
          >
            {children}
            <TooltipTrigger
              payload={gt`Add pane to the right`}
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={gt`Add pane to the right`}
                  onClick={controls.addPane}
                />
              }
            >
              <PlusIcon className="size-4" />
            </TooltipTrigger>
            <TooltipTrigger
              payload={maximizeLabel}
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={maximizeLabel}
                  aria-pressed={controls.maximized}
                  onClick={controls.toggleMaximized}
                />
              }
            >
              {controls.maximized ? (
                <Minimize2Icon className="size-4" />
              ) : (
                <Maximize2Icon className="size-4" />
              )}
            </TooltipTrigger>
            <TooltipTrigger
              payload={gt`Close pane`}
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={gt`Close pane`}
                  onClick={controls.closePane}
                />
              }
            >
              <XIcon className="size-4" />
            </TooltipTrigger>
            <TooltipPopup side="bottom">{payload}</TooltipPopup>
          </div>
        )}
      </Tooltip>
    </TooltipProvider>
  );
}
