import {
  type PluginInstallResult,
  type PluginMarketplaceAction,
  PluginMarketplaceResult,
  type PluginMarketplaceStatus,
} from "@t3tools/contracts";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Argument, Command, Flag } from "effect/cli";

import { projectLocationFlags } from "./config.ts";
import { jsonFlag, printJson, reportThreadErrors, withThreadTools } from "./thread.ts";

const printStatus = Effect.fn("cli.plugin.printStatus")(function* (
  status: PluginMarketplaceStatus,
) {
  if (status.url === undefined) {
    return yield* Console.log("No marketplace is set. Run `t3 plugin marketplace set <url>`.");
  }
  yield* Console.log(`Marketplace: ${status.url}`);
  if (status.error !== undefined) yield* Console.error(status.error);
  for (const plugin of status.plugins) {
    const update = status.updates[plugin.id];
    const state =
      update === undefined
        ? status.installed.includes(plugin.id)
          ? "installed"
          : ""
        : update.rollback
          ? `rolled back: ${update.installed} → ${update.available}`
          : `update available: ${update.installed} → ${update.available}`;
    yield* Console.log(
      [plugin.id, plugin.version ?? "?", state, plugin.description].filter(Boolean).join("  "),
    );
  }
});

const printInstalled = Effect.fn("cli.plugin.printInstalled")(function* (
  results: ReadonlyArray<PluginInstallResult>,
) {
  if (results.length === 0) return yield* Console.log("Everything matches the marketplace.");
  for (const result of results) {
    yield* Console.log(`Installed ${result.pluginId}.`);
    for (const connector of result.missingConnectors) {
      yield* Console.log(`  Needs the ${connector} connector: Add it in Settings > Plugins.`);
    }
    if (result.npmError !== undefined) yield* Console.error(result.npmError);
  }
});

/** Every command goes through the server's `plugin_marketplace` tool, the one agents call too. */
const runAction = (
  flags: { readonly baseDir: Option.Option<string>; readonly json: boolean },
  action: PluginMarketplaceAction,
) =>
  withThreadTools(
    { ...flags, clientLabel: "t3 plugin cli" },
    Effect.fn("cli.plugin.run")(function* (tools) {
      const result = yield* tools.call("plugin_marketplace", action, PluginMarketplaceResult);
      if (flags.json) return yield* printJson(result);
      if (result.installed !== undefined) return yield* printInstalled(result.installed);
      const published = result.published;
      if (published !== undefined) {
        yield* Console.log(`Pushed ${published.branch}.`);
        if (published.mergeRequestOpened) {
          return yield* Console.log("Opened a merge request into main. Merging it publishes.");
        }
        yield* Console.error(
          `Could not open the merge request${published.mergeRequestError ? `: ${published.mergeRequestError}` : "."}`,
        );
        return yield* Console.log(
          published.createMergeRequestUrl === undefined
            ? `Open a merge request from ${published.branch} into main.`
            : `Open it here: ${published.createMergeRequestUrl}`,
        );
      }
      yield* printStatus(result.status);
    }),
  ).pipe(reportThreadErrors);

const pluginIdArgument = Argument.String("id").pipe(Argument.withDescription("Plugin id."));

const statusCommand = Command.make("status", { ...projectLocationFlags, json: jsonFlag }).pipe(
  Command.withDescription("Fetch the marketplace and list its plugins and your updates."),
  Command.withHandler((flags) => runAction(flags, { action: "check" })),
);

const setCommand = Command.make("set", {
  ...projectLocationFlags,
  url: Argument.String("url").pipe(Argument.withDescription("Git URL of the marketplace repo.")),
  json: jsonFlag,
}).pipe(
  Command.withDescription("Set the team marketplace."),
  Command.withHandler((flags) => runAction(flags, { action: "set", url: flags.url })),
);

const marketplaceCommand = Command.make("marketplace").pipe(
  Command.withDescription("Show or set the team plugin marketplace."),
  Command.withSubcommands([setCommand, statusCommand]),
);

const installCommand = Command.make("install", {
  ...projectLocationFlags,
  id: pluginIdArgument,
  force: Flag.Boolean("force").pipe(
    Flag.withDescription("Replace a local plugin with the same id. Its data stays."),
    Flag.withDefault(false),
  ),
  json: jsonFlag,
}).pipe(
  Command.withDescription("Install a plugin from the marketplace's main branch."),
  Command.withHandler((flags) =>
    runAction(flags, { action: "install", pluginId: flags.id, overwrite: flags.force }),
  ),
);

const updateCommand = Command.make("update", {
  ...projectLocationFlags,
  id: pluginIdArgument.pipe(Argument.optional),
  json: jsonFlag,
}).pipe(
  Command.withDescription(
    "Match main: install the version the marketplace has now, newer or rolled back. Without an id, every marketplace plugin.",
  ),
  Command.withHandler((flags) =>
    runAction(flags, {
      action: "update",
      ...(Option.isSome(flags.id) ? { pluginId: flags.id.value } : {}),
    }),
  ),
);

const publishCommand = Command.make("publish", {
  ...projectLocationFlags,
  id: pluginIdArgument,
  json: jsonFlag,
}).pipe(
  Command.withDescription(
    "Push a kept plugin to publish/<id>-<version> and open a merge request into main.",
  ),
  Command.withHandler((flags) => runAction(flags, { action: "publish", pluginId: flags.id })),
);

export const pluginCommand = Command.make("plugin").pipe(
  Command.withDescription("Install, update and publish Tonicode plugins on the team marketplace."),
  Command.withSubcommands([marketplaceCommand, installCommand, updateCommand, publishCommand]),
);
