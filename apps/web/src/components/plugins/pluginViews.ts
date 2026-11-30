import type { ComponentType } from "react";
import * as React from "react";
import * as ReactDOM from "react-dom";
import * as JsxRuntime from "react/jsx-runtime";

import { msg } from "gt-react";
import type { ProjectId } from "@t3tools/contracts";

import { m } from "~/i18n/messages";
import { resolvePrimaryEnvironmentHttpUrl } from "~/environments/primary";
import { readDesktopPrimaryBearerToken } from "~/environments/primary/desktopAuth";

import { usePluginChannel, usePluginRefresh } from "./pluginViewHooks";

export type PluginCall = (method: string, input?: unknown) => Promise<unknown>;
export type PluginFetchFile = (url: string) => Promise<Blob>;
export type PluginViewComponent = ComponentType<{
  readonly call: PluginCall;
  readonly fetchFile: PluginFetchFile;
  /** The JSON the agent passed to `plugin_show`; undefined outside chat. */
  readonly input?: unknown;
}>;
export type PluginViewLoad =
  | { readonly ok: true; readonly View: PluginViewComponent }
  | { readonly ok: false; readonly error: string };

declare global {
  var __tonicodePluginRuntime: Readonly<Record<string, unknown>> | undefined;
}

// shortcut: shares only react and react-dom; add components/ui, cn, lucide, dnd-kit and recharts
// as lazy slots (#26) when a plugin needs them.
const installSharedRuntime = () => {
  globalThis.__tonicodePluginRuntime ??= {
    react: React,
    "react/jsx-runtime": JsxRuntime,
    "react-dom": ReactDOM,
    tonicode: { useChannel: usePluginChannel, useRefresh: usePluginRefresh },
  };
};

async function fetchFromServer(path: string, searchParams?: Record<string, string>) {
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
export async function fetchPluginFile(pluginId: string, url: string): Promise<Blob> {
  if (!url.startsWith(`/api/plugins/${pluginId}/storage/`)) {
    throw new Error(`Not a storage file URL of ${pluginId}: ${url}`);
  }
  const response = await fetchFromServer(url);
  if (!response.ok) throw new Error(`${response.status} ${await response.text()}`);
  return response.blob();
}

async function loadPluginView(
  pluginId: string,
  viewId: string,
  projectId?: ProjectId,
): Promise<PluginViewLoad> {
  try {
    const response = await fetchFromServer(
      `/api/plugins/${pluginId}/views/${viewId}.js`,
      projectId === undefined ? undefined : { projectId },
    );
    const source = await response.text();
    if (!response.ok) return { ok: false, error: source };
    installSharedRuntime();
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
  pluginId: string,
  viewId: string,
  version: string,
  projectId?: ProjectId,
) {
  const key = JSON.stringify([pluginId, viewId, version, projectId]);
  let load = loads.get(key);
  if (!load) {
    load = loadPluginView(pluginId, viewId, projectId);
    loads.set(key, load);
  }
  return load;
}
