import { useState } from "react";
import { createPortal } from "react-dom";
import {
  Button,
  Dialog,
  DialogTrigger,
  DialogPopup,
  DialogTitle,
  DialogDescription,
  Menu,
  MenuTrigger,
  MenuPopup,
  MenuItem,
  Tooltip,
  TooltipTrigger,
  TooltipPopup,
} from "tonicode/ui";

export default function Overlays() {
  const [selection, setSelection] = useState("Ready");
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Dialog>
        <DialogTrigger render={<Button size="sm" variant="outline" />}>Open dialog</DialogTrigger>
        <DialogPopup>
          <DialogTitle>Plugin dialog</DialogTitle>
          <DialogDescription>
            This dialog escapes its view container. Tab stays inside it. Escape closes it and
            restores focus.
          </DialogDescription>
        </DialogPopup>
      </Dialog>
      <Menu>
        <MenuTrigger render={<Button size="sm" variant="outline" />}>Open menu</MenuTrigger>
        <MenuPopup>
          <MenuItem onClick={() => setSelection("Menu selected")}>Select an action</MenuItem>
        </MenuPopup>
      </Menu>
      <Tooltip>
        <TooltipTrigger render={<Button size="sm" variant="ghost" />}>Tooltip</TooltipTrigger>
        <TooltipPopup>Portaled outside the plugin container</TooltipPopup>
      </Tooltip>
      <span role="status">{selection}</span>
      {createPortal(<span className="sr-only">Kitchen sink portal mounted</span>, document.body)}
    </div>
  );
}
