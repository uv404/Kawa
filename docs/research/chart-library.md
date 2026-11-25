# Chart library for plugin views

Research for [#27](https://github.com/uv404/tonicode/issues/27), part of [#23](https://github.com/uv404/tonicode/issues/23). Data gathered 2026-11-26.

## Recommendation

**Recharts 3, used through shadcn's `chart` wrapper** (`ChartContainer`, `ChartTooltip`, `ChartLegend`, colors from `--chart-N` tokens). Plugin views import Recharts components directly; the wrapper only adds theming and tooltip/legend styling.

**Main risk:** models learned mostly Recharts 2 and shadcn's older `hsl(var(--chart-1))` pattern. Recharts 3.0.0 shipped 2025-06-23 [^npm-time], and shadcn lists v3 changes a model can get wrong (use `var(--chart-1)` not `hsl(var(--chart-1))`, no `layout` on `<Bar>` inside a `BarChart` that sets it, and `ChartContainer` needs a height or `min-h-*`, otherwise it renders with no size) [^shadcn-v3]. GLM cannot see the result, so `plugin_check` / `plugin_preview` must catch these: a zero-size chart container as a layout warning, and `hsl(var(` in a view as a lint error. The plugin-authoring skill should show one correct v3 example. The runner-up is Chart.js (see below).

## Context

- Tonicode web uses React `19.3.0` and Tailwind `4.3.3` (`pnpm-workspace.yaml` catalog). Theme tokens are CSS variables in `apps/web/src/index.css` (e.g. `--primary`, `--muted-foreground`, redefined per theme). There are no `--chart-*` tokens yet.
- The only chart today, `apps/web/src/components/usage/UsageProviderChart.tsx`, is hand-built SVG with manual layout constants. Nothing in `apps/web/src/components/ui` covers charts.
- Plugin views are written by GLM 5.3, which has no image input, run in the app, and must work offline on airgapped Windows (#24).

## Comparison

Sizes are min+gzip from bundlephobia's API [^bp] (the whole package, before tree-shaking). License, peers and versions come from the npm registry (`npm view`) [^npm]. Repo activity comes from the GitHub API (`pushed_at`, stars) [^gh].

| | Recharts 3 (+ shadcn chart) | Chart.js 4 + react-chartjs-2 | visx (`@visx/xychart`) | uPlot |
|---|---|---|---|---|
| Version | 3.11.1 | 4.6.2 / 5.3.1 | 4.0.0 | 1.6.32 |
| License | MIT | MIT / MIT | MIT | MIT |
| React 19 peer | `^16.8 … ^19.0.0` (also `react-is`) | wrapper: `^16.8 … ^19.0.0` | `^18 \|\| ^19`, plus `@react-spring/web` | none (vanilla JS) |
| Size (min+gz) | 177 kB | 71 kB + 1 kB | 50 kB + react-spring | 22 kB |
| Rendering | SVG | Canvas | SVG | Canvas |
| CSS variables / dark mode | `fill="var(--chart-1)"` works as-is because it is SVG. shadcn's wrapper maps a `ChartConfig` to `--color-<key>` [^shadcn-v3] | Canvas cannot resolve `var()`. Read tokens with `getComputedStyle` and redraw on theme change [^cjs-colors] | Own theme object (`lightTheme`, `darkTheme`, `buildChartTheme`) [^visx] | Colors as strings in JS options, so same as Chart.js |
| Last push / stars | 2026-11-25 / 27.8k | 2026-11-25 / 67.8k | 2026-06-22 / 21.1k | 2026-11-24 / 10.7k |
| Fit for a text-only model | Good. Declarative JSX (`<BarChart data><Bar dataKey/></BarChart>`), few required props, very common in training data via shadcn | Fair. Options object is well known, but tree-shaken setup requires `Chart.register(...)` for each controller/scale, a classic runtime error, unless you use `chart.js/auto` [^cjs-int] | Poor. Low-level, many props, needs scale config and an extra peer | Poor. Imperative API, less common in training data |

Excluded: **ECharts**. It is Apache-2.0 (MIT-compatible) but 368 kB gzipped [^bp], configured through a large imperative options object, and its React wrapper (`echarts-for-react`) is a separate community package [^npm].

## Why Recharts over Chart.js

- **Theming without code.** SVG paints resolve `var(--token)` at render, so light/dark and custom T3 themes follow automatically. Canvas libraries need JS to read and re-apply tokens on every theme switch, which GLM would have to get right blind.
- **Matches the house style.** shadcn's chart is copy-in source built on Tailwind and CSS variables [^shadcn-v3], like the ~60 Base UI components views already use (#24). We add `components/ui/chart.tsx` and `--chart-1…5` tokens once.
- **Inspectable output.** SVG elements show up in the DOM and accessibility tree, so `plugin_preview` can report empty or zero-size charts. A canvas is a single opaque element.
- **Cost:** about 106 kB more gzipped than Chart.js [^bp] and a Redux Toolkit/immer dependency tree [^npm]. Load it lazily with plugin views only, so it adds nothing to app startup. Offline is not a concern: it is a bundled npm package with no CDN or runtime fetches.

## Follow-ups (not done here)

1. Add `recharts` + `react-is` to the web catalog (Recharts says `react-is` must match the installed React version [^rc-readme]).
2. Copy in shadcn `chart.tsx`, adapted to Base UI tokens, and define `--chart-1…5` for light and dark in `index.css`.
3. Optionally port `UsageProviderChart.tsx` to prove the wrapper (not required).
4. Plugin-authoring skill: one v3 example plus the four v3 rules above. Add the checks to `plugin_check` / `plugin_preview`.

## Sources

[^npm]: npm registry, `npm view <pkg> version license peerDependencies dependencies` for `recharts`, `chart.js`, `react-chartjs-2`, `@visx/xychart`, `uplot`, `echarts`, `echarts-for-react` (2026-11-26). https://www.npmjs.com/package/recharts
[^npm-time]: `npm view recharts time` gives 3.0.0 on 2025-06-23 and the last 2.x (2.15.4) on 2025-06-20.
[^bp]: bundlephobia size API, e.g. https://bundlephobia.com/api/size?package=recharts. Recharts 176,959 B, chart.js 70,623 B, react-chartjs-2 1,027 B, @visx/xychart 50,282 B, uplot 21,856 B, echarts 367,958 B (gzip).
[^gh]: GitHub REST `repos/{owner}/{repo}`: recharts/recharts, chartjs/Chart.js, reactchartjs/react-chartjs-2, airbnb/visx, leeoniya/uPlot, apache/echarts, shadcn-ui/ui.
[^shadcn-v3]: shadcn/ui chart docs, "Updating to Recharts v3" and "We do not wrap Recharts". https://ui.shadcn.com/docs/components/chart (source: `shadcn-ui/ui` `apps/v4/content/docs/components/radix/chart.mdx`).
[^cjs-colors]: Chart.js docs, Colors (colors are passed as values in options and `Chart.defaults`). https://www.chartjs.org/docs/latest/general/colors.html
[^cjs-int]: Chart.js docs, Integration: "it is necessary to import and register the controllers, elements, scales and plugins you are going to use", or use `chart.js/auto`. https://www.chartjs.org/docs/latest/getting-started/integration.html
[^visx]: visx xychart README (theming via `lightTheme`/`darkTheme`/`buildChartTheme`, and react-spring as a required peer). https://github.com/airbnb/visx/tree/master/packages/visx-xychart
[^rc-readme]: Recharts README, Installation: "`react-is` needs to match the version of your installed `react` package." https://github.com/recharts/recharts#installation
