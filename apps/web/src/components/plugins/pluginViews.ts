import type { ComponentType } from "react";
import * as React from "react";
import * as ReactDOM from "react-dom";
import * as JsxRuntime from "react/jsx-runtime";

import { msg } from "gt-react";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts";

import { m } from "~/i18n/messages";
import { resolvePrimaryEnvironmentHttpUrl } from "~/environments/primary";
import { readDesktopPrimaryBearerToken } from "~/environments/primary/desktopAuth";

import { fetchPluginResource } from "../../state/plugins";

import {
  usePluginChannel,
  usePluginRefresh,
  usePluginLayout,
  usePluginPreviewRefresh,
  pluginPreviewChannel,
  pluginPreviewLayout,
} from "./pluginViewHooks";

export type PluginCall = (method: string, input?: unknown) => Promise<unknown>;
export type PluginFetchFile = (url: string) => Promise<Blob>;
export type PluginViewComponent = ComponentType<
  {
    readonly call: PluginCall;
    readonly fetchFile: PluginFetchFile;
    /** The JSON the agent passed to `plugin_show`; undefined outside chat. */
    readonly input?: unknown;
  } & Partial<PluginInteractionActions>
>;
/** What a `pendingInteractions` view gets to answer the form it shows. */
export type PluginInteractionActions = {
  readonly submit: (value: unknown) => Promise<void>;
  readonly cancel: () => Promise<void>;
};
export type PluginViewLoad =
  | { readonly ok: true; readonly View: PluginViewComponent }
  | { readonly ok: false; readonly error: string };

declare global {
  var __tonicodePluginRuntime: Record<string, unknown> | undefined;
}

// Heavy modules a view can import, loaded the first time a view imports one.
const LAZY_SHARED_MODULES: Readonly<Record<string, () => Promise<unknown>>> = {
  "tonicode/ui": () => import("./pluginUiModule"),
  "lucide-react": () => import("lucide-react"),
  recharts: () => import("recharts"),
  "@dnd-kit/core": () => import("@dnd-kit/core"),
  "@dnd-kit/sortable": () => import("@dnd-kit/sortable"),
  "@dnd-kit/utilities": () => import("@dnd-kit/utilities"),
  "@dnd-kit/modifiers": () => import("@dnd-kit/modifiers"),
};

/** Shared modules a built view reads; the server bundles each import as a runtime lookup. */
export function sharedModulesOf(source: string): ReadonlyArray<string> {
  const names = new Set<string>();
  for (const match of source.matchAll(/__tonicodePluginRuntime\[("(?:[^"\\]|\\.)*")\]/g)) {
    names.add(JSON.parse(match[1]!) as string);
  }
  return [...names];
}

async function installSharedRuntime(source: string) {
  const hooks = globalThis.__tonicodePluginPreview
    ? {
        useChannel: pluginPreviewChannel,
        useRefresh: usePluginPreviewRefresh,
        useLayout: pluginPreviewLayout,
      }
    : {
        useChannel: usePluginChannel,
        useRefresh: usePluginRefresh,
        useLayout: usePluginLayout,
      };
  const runtime = (globalThis.__tonicodePluginRuntime ??= {
    react: React,
    "react/jsx-runtime": JsxRuntime,
    "react-dom": ReactDOM,
    tonicode: hooks,
  });
  await Promise.all(
    sharedModulesOf(source).map(async (name) => {
      const load = LAZY_SHARED_MODULES[name];
      if (load && !(name in runtime)) runtime[name] = await load();
    }),
  );
}

async function fetchFromServer(
  environmentId: EnvironmentId | null,
  path: string,
  searchParams?: Record<string, string>,
) {
  if (environmentId !== null) return fetchPluginResource(environmentId, path, searchParams);
  // The resolver sets `pathname`, which escapes a `?` in the path to %3F.
  const url = resolvePrimaryEnvironmentHttpUrl(path, searchParams);
  // Desktop reaches its server on another origin with a bearer token; the browser uses its cookie.
  const bearer = await readDesktopPrimaryBearerToken();
  return fetch(
    url,
    bearer ? { headers: { authorization: `Bearer ${bearer}` } } : { credentials: "include" },
  );
}

/** Fetches a file the plugin stored, by the URL its server code's `fileUrl` returned. */
export async function fetchPluginFile(
  environmentId: EnvironmentId | null,
  pluginId: string,
  url: string,
): Promise<Blob> {
  if (!url.startsWith(`/api/plugins/${pluginId}/storage/`)) {
    throw new Error(`Not a storage file URL of ${pluginId}: ${url}`);
  }
  const response = await fetchFromServer(environmentId, url);
  if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
  return response.blob();
}

/** Fetches a file a plugin's brand names, by the URL in its `brand` from the plugin list. */
export async function fetchPluginBrandFile(
  environmentId: EnvironmentId | null,
  url: string,
): Promise<Blob> {
  if (!/^\/api\/plugins\/[a-z0-9-]+\/brand\//.test(url)) {
    throw new Error(`Not a brand file URL: ${url}`);
  }
  const response = await fetchFromServer(environmentId, url);
  if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
  return response.blob();
}

async function loadPluginView(
  environmentId: EnvironmentId | null,
  pluginId: string,
  viewId: string,
  projectId?: ProjectId,
): Promise<PluginViewLoad> {
  try {
    const response = await fetchFromServer(
      environmentId,
      `/api/plugins/${pluginId}/views/${viewId}.js`,
      projectId === undefined ? undefined : { projectId },
    );
    const source = await response.text();
    if (!response.ok) return { ok: false, error: source };
    await installSharedRuntime(source);
    const moduleUrl = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
    const module = (await import(/* @vite-ignore */ moduleUrl)) as { default?: unknown };
    URL.revokeObjectURL(moduleUrl);
    if (typeof module.default !== "function") {
      return { ok: false, error: m(msg("The view must default-export a React component.")) };
    }
    return { ok: true, View: module.default as PluginViewComponent };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

const loads = new Map<string, Promise<PluginViewLoad>>();

/** One load per key for `use()`; a new `version` (plugin revision or retry) loads the view again. */
export function pluginViewLoad(
  environmentId: EnvironmentId | null,
  pluginId: string,
  viewId: string,
  version: string,
  projectId?: ProjectId,
) {
  const key = JSON.stringify([environmentId, pluginId, viewId, version, projectId]);
  let load = loads.get(key);
  if (!load) {
    load = loadPluginView(environmentId, pluginId, viewId, projectId);
    loads.set(key, load);
  }
  return load;
}
