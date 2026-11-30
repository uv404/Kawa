import type { ComponentProps, CSSProperties, ReactNode } from "react";
import { createContext, use } from "react";
import { Legend, ResponsiveContainer, Tooltip } from "recharts";

import { cn } from "~/lib/utils";

/**
 * The subset of shadcn's chart wrapper that plugin views use: each config key gets a
 * `--color-<key>` variable, so series write `fill="var(--color-desktop)"`. Colors come from
 * the theme's `--chart-1…5` tokens, which follow light and dark mode without JS.
 */
export type ChartConfig = Record<string, { label?: ReactNode; color?: string }>;

const ChartContext = createContext<ChartConfig>({});

export function ChartContainer({
  config,
  className,
  style,
  children,
  ...props
}: Omit<ComponentProps<"div">, "children"> & {
  config: ChartConfig;
  children: ComponentProps<typeof ResponsiveContainer>["children"];
}) {
  const colors: Record<string, string> = {};
  for (const [key, entry] of Object.entries(config)) {
    if (entry.color) colors[`--color-${key}`] = entry.color;
  }
  return (
    <ChartContext value={config}>
      <div
        data-slot="chart"
        // A default size: a container with no height draws nothing.
        className={cn(
          "aspect-video min-h-32 w-full text-xs [&_.recharts-cartesian-axis-tick_text]:fill-muted-foreground [&_.recharts-cartesian-grid_line]:stroke-border/60 [&_.recharts-surface]:outline-none",
          className,
        )}
        style={{ ...colors, ...style } as CSSProperties}
        {...props}
      >
        <ResponsiveContainer>{children}</ResponsiveContainer>
      </div>
    </ChartContext>
  );
}

export const ChartTooltip = Tooltip;
export const ChartLegend = Legend;

interface ChartPayloadItem {
  readonly dataKey?: unknown;
  readonly name?: unknown;
  readonly value?: unknown;
  readonly color?: string;
}

const labelOf = (config: ChartConfig, item: ChartPayloadItem) => {
  const key = String(item.dataKey ?? item.name ?? "");
  return config[key]?.label ?? key;
};

export function ChartTooltipContent(props: {
  active?: boolean;
  payload?: ReadonlyArray<ChartPayloadItem>;
  label?: ReactNode;
  hideLabel?: boolean;
}) {
  const config = use(ChartContext);
  if (!props.active || !props.payload?.length) return null;
  return (
    <div className="grid min-w-32 gap-1 rounded-lg border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md">
      {props.hideLabel ? null : <div className="font-medium">{props.label}</div>}
      {props.payload.map((item) => (
        <div key={String(item.dataKey ?? item.name)} className="flex items-center gap-2">
          <span className="size-2.5 shrink-0 rounded-sm" style={{ background: item.color }} />
          <span className="text-muted-foreground">{labelOf(config, item)}</span>
          <span className="ms-auto font-mono tabular-nums">{String(item.value ?? "")}</span>
        </div>
      ))}
    </div>
  );
}

export function ChartLegendContent(props: { payload?: ReadonlyArray<ChartPayloadItem> }) {
  const config = use(ChartContext);
  if (!props.payload?.length) return null;
  return (
    <div className="flex items-center justify-center gap-4 pt-3 text-xs">
      {props.payload.map((item) => (
        <div key={String(item.dataKey ?? item.name)} className="flex items-center gap-1.5">
          <span className="size-2 shrink-0 rounded-sm" style={{ background: item.color }} />
          {labelOf(config, item)}
        </div>
      ))}
    </div>
  );
}
