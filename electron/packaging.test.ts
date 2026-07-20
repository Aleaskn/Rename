import path from "node:path";
import { describe, expect, it } from "vitest";
import { resolveConfig } from "vite";

describe("renderer packaging", () => {
  it("usa asset relativi compatibili con file://", async () => {
    const config = await resolveConfig({ configFile: path.resolve("vite.config.ts") }, "build");
    expect(config.base).toBe("./");
  });
});
