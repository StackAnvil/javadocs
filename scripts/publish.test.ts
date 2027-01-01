import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { javadocArgs } from "./publish";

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
    const scripts = join(source, "src");
    await mkdir(scripts);
    await writeFile(join(scripts, "model.ts"), `export const getTargets = () => ({
      viabedrock: "bedrock-camera", "viafabricplus-bedrock": "oreui",
    });`);
    await writeFile(join(scripts, "build.ts"), `
      import { join } from "node:path";
      export function prepareBuildInputs(ids, targets, root) {
        return new Map(ids.map(id => [id, { gradleArguments: targets[id]
          ? ["--include-build", join(root, "libs", targets[id])]
          : [] }]));
      }
    `);

    const commands = await javadocArgs(source);
    const args = commands.get("viabedrock");
    for (const arg of [
      `-PstackanvilMavenRepo=${join(source, ".stackanvil", "maven")}`,
      "-PstackanvilCubeConverterVersion=1.3-StackAnvil.abc12345",
      "-PstackanvilViaBedrockVersion=0.0.33-StackAnvil.abc12345",
      "-PstackanvilViaFabricPlusVersion=5.2.2-SNAPSHOT",
      "-PstackanvilLibDataChannelVersion=0.24.6.0-stackanvil.2",
    ]) expect(args).toContain(arg);
    expect(args?.slice(-3)).toEqual(["--include-build", join(source, "libs", "bedrock-camera"), "javadoc"]);
    expect(commands.get("viafabricplus-bedrock")?.slice(-3))
      .toEqual(["--include-build", join(source, "libs", "oreui"), "javadoc"]);
    expect(commands.get("cubeconverter")?.at(-1)).toBe(":javadoc");
  } finally {
    await rm(source, { recursive: true, force: true });
  }
});
