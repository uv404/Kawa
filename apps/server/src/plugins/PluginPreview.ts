import {
  PLUGIN_PREVIEW_PATH,
  type PluginPreviewInput,
  type PluginBrandInfo,
  type ThreadId,
} from "@t3tools/contracts";
import {
  clampHtmlRenderHeight,
  injectHtmlRenderBootstrap,
  type HtmlRenderReference,
} from "@t3tools/shared/htmlRender";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { resolveAttachmentRelativePath } from "../attachmentPaths.ts";
import { createAttachmentId } from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import { inspectPreviewLayout } from "../preview/PreviewLayout.ts";
import * as ServerBrowser from "../preview/ServerBrowser.ts";
import { consoleText, withoutDataPayload } from "../preview/ServerBrowserPage.ts";
import * as PluginHost from "./PluginHost.ts";
import { inspectPluginView } from "./PluginViewChecks.ts";

const ORIGIN = "https://tonicode-plugin-preview.invalid";
const PAGE_URL = `${ORIGIN}${PLUGIN_PREVIEW_PATH}`;
const ROOT_SELECTOR = "[data-plugin-preview-root]";
const SETTLE_TIMEOUT_MS = 12_000;

export class PluginPreviewError extends Schema.TaggedError<PluginPreviewError>()(
  "PluginPreviewError",
  { message: Schema.String, cause: Schema.optionalKey(Schema.Defect()) },
) {}

export class PluginPreview extends Context.Service<
  PluginPreview,
  {
    readonly preview: (
      input: PluginPreviewInput,
      threadId: ThreadId,
    ) => Effect.Effect<
      { readonly report: string; readonly htmlRender?: HtmlRenderReference },
      PluginPreviewError
    >;
  }
>()("t3/plugins/PluginPreview") {}

const shorten = (text: string, limit: number) =>
  text.length <= limit ? text : `${text.slice(0, limit)}… [truncated]`;

const section = (title: string, entries: ReadonlyArray<string>, limit = 435) => {
  const body = entries.length === 0 ? "None." : entries.map((entry) => `- ${entry}`).join("\n");
  return `${title}\n${shorten(body, limit)}`;
};

const textReport = (input: {
  readonly snapshot?: string | undefined;
  readonly viewErrors?: ReadonlyArray<string>;
  readonly consoleErrors?: ReadonlyArray<string>;
  readonly failedCalls?: ReadonlyArray<string>;
  readonly networkErrors?: ReadonlyArray<string>;
  readonly layoutWarnings?: ReadonlyArray<string>;
}) =>
  [
    `Accessibility snapshot\n${input.snapshot === undefined ? "Unavailable." : shorten(input.snapshot || "Empty.", 2_000)}`,
    section("View errors", input.viewErrors ?? []),
    section("Console errors and warnings", input.consoleErrors ?? []),
    section("Failed data calls", input.failedCalls ?? [], 550),
    section("Failed network requests", input.networkErrors ?? []),
    section("Layout warnings", input.layoutWarnings ?? [], 900),
  ].join("\n\n");

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const host = yield* PluginHost.PluginHost;
  const browser = yield* ServerBrowser.ServerBrowser;
  const capacity = yield* Semaphore.make(2);
  const services = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const runPromise = Effect.runPromiseWith(services);

  const publish = Effect.fn("PluginPreview.publish")(function* (
    threadId: ThreadId,
    input: PluginPreviewInput,
    png: Buffer,
  ) {
    const attachmentId = createAttachmentId(threadId, "html");
    const file =
      attachmentId &&
      resolveAttachmentRelativePath({
        attachmentsDir: config.attachmentsDir,
        relativePath: `${attachmentId}.html`,
      });
    if (!attachmentId || !file)
      return yield* new PluginPreviewError({ message: "Invalid thread id." });
    const html = injectHtmlRenderBootstrap(
      `<!doctype html><meta name="viewport" content="width=device-width"><style>body{margin:0}img{display:block;max-width:100%;height:auto}</style><img alt="Plugin preview" width="${input.width}" height="${input.height}" src="data:image/png;base64,${png.toString("base64")}">`,
    );
    yield* fs.writeFileString(file, html).pipe(Effect.uninterruptible);
    return {
      attachmentId,
      title: `${input.pluginId} / ${input.viewId}`.slice(0, 200),
      height: clampHtmlRenderHeight(input.height),
    } satisfies HtmlRenderReference;
  });

  const render = Effect.fn("PluginPreview.render")(function* (
    input: PluginPreviewInput,
    staticDir: string,
    bundle: string,
  ) {
    const page = yield* browser.scratchPage({ width: input.width, height: input.height }).pipe(
      Effect.mapError(
        (cause) =>
          new PluginPreviewError({
            message:
              "The plugin preview browser could not start. Check the server preview browser installation.",
            cause,
          }),
      ),
    );
    const brand = yield* host.previewBrand(input.pluginId);
    const brandFiles = new Map<string, string>();
    if (brand !== undefined) {
      const urls = [
        brand.logoUrl,
        brand.faviconUrl,
        brand.themeUrl,
        ...(brand.themes ?? []).map((theme) => theme.url),
        ...brand.fonts.map((font) => font.url),
      ];
      const prefix = `/api/plugins/${input.pluginId}/brand/`;
      for (const url of urls) {
        const file = url.slice(prefix.length).split("/").map(decodeURIComponent).join("/");
        const location = yield* host.brandFile(input.pluginId, file, true);
        if (location !== undefined) brandFiles.set(url, location);
      }
    }
    const signal = yield* Effect.abortSignal;
    return yield* Effect.tryPromise({
      try: async () => {
        const viewErrors = new Set<string>();
        const consoleErrors = new Set<string>();
        const failedCalls = new Set<string>();
        const networkErrors = new Set<string>();
        const pending = new Map<number, string>();
        let nextCall = 0;
        const add = (entries: Set<string>, text: string) => {
          if (entries.size < 8) entries.add(shorten(text, 600));
        };
        const viewPath = `/api/plugins/${input.pluginId}/views/${input.viewId}.js`;
        const networkName = (url: string) =>
          url.startsWith(ORIGIN + "/") ? url.slice(ORIGIN.length) : withoutDataPayload(url);

        page.on("console", (entry) => {
          if (entry.type() === "error" || entry.type() === "warning") {
            add(consoleErrors, `[${entry.type()}] ${consoleText(entry)}`);
          }
        });
        page.on("pageerror", (error) => add(viewErrors, error.message));
        page.on("requestfailed", (request) =>
          add(
            networkErrors,
            `${request.method()} ${networkName(request.url())}: ${request.failure()?.errorText}`,
          ),
        );
        page.on("response", (response) => {
          if (response.status() >= 400) {
            add(
              networkErrors,
              `${response.request().method()} ${networkName(response.url())}: HTTP ${response.status()}`,
            );
          }
        });

        await page.exposeBinding(
          "__tonicodePreviewCall",
          async ({ frame }, method: unknown, value: unknown) => {
            if (
              frame !== page.mainFrame() ||
              frame.url() !== PAGE_URL ||
              typeof method !== "string"
            ) {
              return { ok: false, error: "Invalid plugin preview call." };
            }
            const id = nextCall++;
            pending.set(id, method);
            try {
              const result = await runPromise(
                host.call({ pluginId: input.pluginId, method, input: value }).pipe(Effect.result),
                { signal },
              );
              if (result._tag === "Success") return { ok: true, value: result.success };
              add(failedCalls, `${method}: ${result.failure.message}`);
              return { ok: false, error: result.failure.message };
            } finally {
              pending.delete(id);
            }
          },
        );
        await page.exposeBinding("__tonicodePreviewViewError", ({ frame }, message: unknown) => {
          if (
            frame === page.mainFrame() &&
            frame.url() === PAGE_URL &&
            typeof message === "string"
          ) {
            add(viewErrors, message);
          }
        });

        await page.addInitScript(
          (preview: { input: PluginPreviewInput; brand?: PluginBrandInfo }) => {
            Object.assign(globalThis, {
              __tonicodePluginPreview: preview.input,
              __tonicodePluginPreviewBrand: preview.brand,
            });
          },
          { input, ...(brand === undefined ? {} : { brand }) },
        );
        if (input.appearance !== undefined)
          await page.emulateMedia({ colorScheme: input.appearance });
        // Serve the installed web build at an isolated origin. Only this view and its call binding
        // are available there, so the page needs no environment credential or running dev server.
        const context = page.context();
        await context.routeWebSocket("**/*", (socket) => socket.close());
        await context.route("**/*", async (route) => {
          const request = route.request();
          const url = new URL(request.url());
          if (url.origin !== ORIGIN || request.method() !== "GET")
            return route.abort("blockedbyclient");
          if (request.isNavigationRequest()) {
            return request.url() === PAGE_URL && request.frame() === page.mainFrame()
              ? route.fulfill({ path: path.join(staticDir, "index.html") })
              : route.abort("blockedbyclient");
          }
          const brandFile = brandFiles.get(url.pathname);
          if (brandFile !== undefined) return route.fulfill({ path: brandFile });
          if (url.pathname === viewPath) {
            return route.fulfill({ body: bundle, contentType: "text/javascript" });
          }
          if (!/^\/(?:assets\/)?[\w.-]+\.[\w]+$/.test(url.pathname)) {
            return route.abort("blockedbyclient");
          }
          return route
            .fulfill({ path: path.join(staticDir, url.pathname.slice(1)) })
            .catch(() => route.fulfill({ status: 404, body: "Asset not found" }));
        });

        await page.goto(PAGE_URL, { waitUntil: "domcontentloaded", timeout: SETTLE_TIMEOUT_MS });
        const root = page.locator(ROOT_SELECTOR);
        const settled = await page
          .waitForFunction(
            `(() => {
              const ready = document.querySelector("[data-plugin-preview-ready]") &&
                document.fonts.status === "loaded" && !window.__tonicodePreviewPending;
              window.__tonicodePreviewReadyFrames = ready
                ? (window.__tonicodePreviewReadyFrames ?? 0) + 1
                : 0;
              return window.__tonicodePreviewReadyFrames >= 3;
            })()`,
            undefined,
            { timeout: SETTLE_TIMEOUT_MS },
          )
          .then(
            () => true,
            () => false,
          );
        if (!settled)
          add(
            viewErrors,
            "The view did not finish rendering or loading data before the preview deadline.",
          );
        for (const method of pending.values())
          add(failedCalls, `${method}: Still pending at capture.`);

        let snapshot: string | undefined;
        const layoutWarnings: Array<string> = [];
        if (await root.count()) {
          // The same check preview_snapshot runs, plus what only plugin views get wrong.
          const [layout, view] = await Promise.all([
            inspectPreviewLayout(page, ROOT_SELECTOR).catch(() => undefined),
            inspectPluginView(page, ROOT_SELECTOR).catch(() => undefined),
          ]);
          layoutWarnings.push(...(layout ?? []), ...(view ?? []));
          const loadError = await root
            .locator("[data-plugin-preview-load-error]")
            .allTextContents();
          for (const message of loadError) add(viewErrors, message);
          snapshot = await root.ariaSnapshot({ timeout: 2_000 }).catch((error: unknown) => {
            add(viewErrors, `Accessibility snapshot failed: ${String(error)}`);
            return undefined;
          });
        }
        const png = await page.screenshot({ timeout: 2_000, scale: "css" }).catch(() => undefined);
        return {
          png,
          text: textReport({
            snapshot,
            viewErrors: [...viewErrors],
            consoleErrors: [...consoleErrors],
            failedCalls: [...failedCalls],
            networkErrors: [...networkErrors],
            layoutWarnings,
          }),
        };
      },
      catch: (cause) =>
        new PluginPreviewError({
          message: `Plugin preview failed: ${shorten(String(cause), 800)}`,
          cause,
        }),
    }).pipe(
      Effect.timeoutOrElse({
        duration: "30 seconds",
        orElse: () =>
          Effect.fail(
            new PluginPreviewError({
              message: "The plugin preview did not complete within 30 seconds.",
            }),
          ),
      }),
    );
  });

  const preview = Effect.fn("PluginPreview.preview")(function* (
    input: PluginPreviewInput,
    threadId: ThreadId,
  ) {
    const heading = shorten(
      `${input.pluginId} / ${input.viewId} · ${input.placement} · ${input.width} × ${input.height}`,
      425,
    );
    const bundle = yield* host
      .buildView(input.pluginId, input.viewId, undefined, input.placement)
      .pipe(Effect.result);
    if (bundle._tag === "Failure") {
      return { report: `${heading}\n\n${textReport({ viewErrors: [bundle.failure.message] })}` };
    }
    const staticDir =
      config.staticDir ??
      (yield* ServerConfig.resolveStaticDir().pipe(Effect.provideContext(services)));
    if (!staticDir) {
      return yield* new PluginPreviewError({
        message:
          "The web client build is missing. Run vp run @t3tools/web#build from the repository root.",
      });
    }
    const { png, text } = yield* capacity.withPermits(1)(
      render(input, staticDir, bundle.success).pipe(Effect.scoped),
    );
    // Keep the whole MCP result within the tool output parser's 16 KiB metadata window.
    const report = `${heading}\n\n${text}`;
    const image = png && (yield* publish(threadId, input, png).pipe(Effect.option));
    return image?._tag === "Some"
      ? { report, htmlRender: image.value }
      : { report: `${report}\n\nScreenshot unavailable.` };
  });

  return PluginPreview.of({ preview });
});

export const layer = Layer.effect(PluginPreview, make);
