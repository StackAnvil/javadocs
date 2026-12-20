import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dependencyArgs } from "./publish";

test("Javadoc resolves the exact artifacts published by the release build", async () => {
  const source = await mkdtemp(join(tmpdir(), "javadocs-"));
  try {
    for (const [target, coordinates] of [
      ["cubeconverter", "org.oryxel.cube:vv-json:1.3-StackAnvil.abc12345"],
      ["viabedrock", "net.raphimc:ViaBedrock:0.0.33-StackAnvil.abc12345"],
      ["viafabricplus", "com.viaversion:viafabricplus:5.2.2-SNAPSHOT"],
    ] as const) {
      const dir = join(source, "dist", target);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, "manifest.json"), JSON.stringify({ coordinates }));
    }
    await writeFile(join(source, "libdatachannel.json"), JSON.stringify({ version: "0.24.6.0-stackanvil.2" }));

    const args = await dependencyArgs(source);
    for (const arg of [
      `-PstackanvilMavenRepo=${join(source, ".stackanvil", "maven")}`,
      "-PstackanvilCubeConverterVersion=1.3-StackAnvil.abc12345",
      "-PstackanvilViaBedrockVersion=0.0.33-StackAnvil.abc12345",
      "-PstackanvilViaFabricPlusVersion=5.2.2-SNAPSHOT",
      "-PstackanvilLibDataChannelVersion=0.24.6.0-stackanvil.2",
    ]) expect(args).toContain(arg);
  } finally {
    await rm(source, { recursive: true, force: true });
  }
});
