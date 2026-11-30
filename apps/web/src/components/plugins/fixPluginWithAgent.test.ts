import { describe, expect, it } from "vite-plus/test";

import { fixPluginPrompt } from "./fixPluginWithAgent";

describe("fixPluginPrompt", () => {
  it("gives the agent the plugin, its folder and the error", () => {
    const prompt = fixPluginPrompt({
      id: "quota-meter",
      folder: "C:\\Users\\me\\.t3\\plugins\\quota-meter",
      error: "quota-meter: Plugin build failed: views/Meter.tsx:3:7: Unexpected token",
      manifest: {
        id: "quota-meter",
        name: "Quota meter",
        description: "",
        version: "1.0.0",
      },
    });
    expect(prompt).toContain('"Quota meter" (quota-meter) failed');
    expect(prompt).toContain("Plugin folder: C:\\Users\\me\\.t3\\plugins\\quota-meter");
    expect(prompt).toContain("views/Meter.tsx:3:7: Unexpected token");
    expect(prompt).toContain('plugin_check on "quota-meter"');
  });
});
