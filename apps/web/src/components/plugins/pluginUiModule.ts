// `tonicode/ui` for plugin views: the app's own components, so views match the app and its theme.
// Shared exports are a compatibility surface for kept plugins; keep app navigation and state private.
export { Alert, AlertTitle, AlertDescription, AlertAction } from "../ui/alert";
export {
  AlertDialog,
  AlertDialogPortal,
  AlertDialogBackdrop,
  AlertDialogPopup,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogClose,
  AlertDialogAction,
} from "../ui/alert-dialog";
export { Badge } from "../ui/badge";
export { Button, InlineButton } from "../ui/button";
export type { ButtonSize, ButtonVariant } from "../ui/button";
export { Checkbox, CheckboxMark } from "../ui/checkbox";
export {
  Collapsible,
  CollapsibleTrigger,
  CollapsiblePanel,
  CollapsibleContent,
} from "../ui/collapsible";
export { ColorSaturationValuePlane, ColorHueSlider } from "../ui/color-picker";
export {
  Combobox,
  ComboboxInput,
  ComboboxSearchInput,
  ComboboxTrigger,
  ComboboxPopup,
  ComboboxItem,
  ComboboxEmpty,
  ComboboxList,
  ComboboxClear,
  ComboboxStatus,
  useComboboxFilter,
} from "../ui/combobox";
export {
  ControlledOpenContext,
  renderRetainedPopup,
  Dialog,
  DialogTrigger,
  DialogPortal,
  DialogClose,
  DialogAction,
  useDialogActionInitialFocus,
  DialogBackdrop,
  DialogBackdrop as DialogOverlay,
  DialogPopup,
  DialogPopup as DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
  DialogPanel,
  DialogViewport,
} from "../ui/dialog";
export {
  Empty,
  EmptyHeader,
  EmptyTitle,
  EmptyDescription,
  EmptyContent,
  EmptyMedia,
} from "../ui/empty";
export { Input } from "../ui/input";
export type { InputProps } from "../ui/input";
export { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
export { Kbd, KbdGroup } from "../ui/kbd";
export { Label } from "../ui/label";
export {
  NumberField,
  NumberFieldGroup,
  NumberFieldDecrement,
  NumberFieldIncrement,
  NumberFieldInput,
} from "../ui/number-field";
export {
  Menu,
  Menu as DropdownMenu,
  MenuTrigger,
  MenuTrigger as DropdownMenuTrigger,
  MenuPopup,
  MenuPopup as DropdownMenuContent,
  MenuSearchInput,
  MenuGroup,
  MenuGroup as DropdownMenuGroup,
  MenuItem,
  MenuItemLabel,
  MenuItem as DropdownMenuItem,
  MenuCheckboxItem,
  MenuCheckboxItem as DropdownMenuCheckboxItem,
  MenuRadioGroup,
  MenuRadioGroup as DropdownMenuRadioGroup,
  MenuRadioItem,
  MenuRadioItem as DropdownMenuRadioItem,
  MenuRadioItemIndicator,
  MenuGroupLabel,
  MenuGroupLabel as DropdownMenuLabel,
  MenuSeparator,
  MenuSeparator as DropdownMenuSeparator,
  MenuItemDetail,
  MenuShortcut,
  MenuShortcut as DropdownMenuShortcut,
  MenuSub,
  MenuSub as DropdownMenuSub,
  MenuSubTrigger,
  MenuSubTrigger as DropdownMenuSubTrigger,
  MenuSubPopup,
  MenuSubPopup as DropdownMenuSubContent,
} from "../ui/menu";
export {
  PopoverCreateHandle,
  Popover,
  PopoverTrigger,
  PopoverPopup,
  PopoverPopup as PopoverContent,
  PopoverTitle,
  PopoverClose,
} from "../ui/popover";
export { RadioGroup, Radio, Radio as RadioGroupItem } from "../ui/radio-group";
export { getVirtualizedScrollFadeClassName, ScrollArea, ScrollBar } from "../ui/scroll-area";
export {
  Select,
  SelectTrigger,
  SelectButton,
  SelectValue,
  SelectPopup,
  SelectPopup as SelectContent,
  SelectItem,
  SelectGroup,
  SelectGroupLabel,
} from "../ui/select";
export { Separator } from "../ui/separator";
export { Skeleton } from "../ui/skeleton";
export { Spinner } from "../ui/spinner";
export { Switch } from "../ui/switch";
export { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from "../ui/table";
export { Tabs, TabsList, TabsTrigger, TabsContent } from "../ui/tabs";
export { Textarea } from "../ui/textarea";
export type { TextareaProps } from "../ui/textarea";
export { ToggleGroup, Toggle, Toggle as ToggleGroupItem } from "../ui/toggle-group";
export {
  TooltipProvider,
  Tooltip,
  TooltipTrigger,
  TooltipPopup,
  TooltipScrollDismissArea,
  useTooltipHoldPositionOnExit,
  useTooltipScrollTracker,
} from "../ui/tooltip";
export { cn } from "~/lib/utils";
export * from "./pluginChart";
