import type { ScopedThreadRef } from "@t3tools/contracts";
import type { ReactNode } from "react";

import { useThreadShell } from "~/state/entities";
import { usePlugins } from "~/state/plugins";
import { PluginViewPanel } from "./PluginViewPanel";
import { pluginCodeFenceRenderer } from "./pluginCodeFenceRenderer";

export type PluginCodeFenceStatus = "streaming" | "closed" | "unclosed";

/** A fenced code block in a plugin's view when one claims its language; `fallback` otherwise. */
export function PluginCodeFence(props: {
  threadRef: ScopedThreadRef;
  code: string;
  language: string;
  status: PluginCodeFenceStatus;
  fallback: ReactNode;
}) {
  const plugins = usePlugins(props.threadRef.environmentId);
  const projectId = useThreadShell(props.threadRef)?.projectId;
  const renderer = pluginCodeFenceRenderer(
    plugins,
    props.language,
    props.threadRef.threadId,
    projectId,
  );
  if (renderer === undefined) return props.fallback;
  return (
    <div className="min-w-0">
      <PluginViewPanel
        environmentId={props.threadRef.environmentId}
        pluginId={renderer.pluginId}
        viewId={renderer.viewId}
        projectId={projectId}
        input={{ code: props.code, language: props.language, status: props.status }}
        shown
        fallback={props.fallback}
      />
    </div>
  );
}
