import { existsSync } from "node:fs";
import { copyFile, cp, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const source = join(root, ".source");
const stage = join(root, ".generated-site");
const site = join(root, "site");
const publishedFile = join(root, "published.json");
const sourceRepository = "StackAnvil/patches";
const projects = [
  { id: "viabedrock", name: "ViaBedrock", java: "25" },
  { id: "viafabricplus-bedrock", name: "ViaFabricPlus Bedrock add-on", java: "25" },
  { id: "cubeconverter", name: "CubeConverter", java: "17" },
  { id: "viaproxy", name: "ViaProxy", java: "25" },
] as const;

async function run(program: string, args: string[], cwd = root, env = process.env): Promise<void> {
  const child = Bun.spawn([program, ...args], { cwd, env, stdio: ["inherit", "inherit", "inherit"] });
  const code = await child.exited;
  if (code !== 0) throw new Error(`${program} exited with code ${code}`);
}

async function capture(program: string, args: string[]): Promise<string> {
  const child = Bun.spawn([program, ...args], { cwd: root, stdio: ["ignore", "pipe", "inherit"] });
  const [output, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  if (code !== 0) throw new Error(`${program} exited with code ${code}`);
  return output.trim();
}

// Release builds embed the native OreUI shaping libraries, which only the patches release
// workflow can compile for every platform. Reuse the copies shipped in the release JAR.
async function prepareOreUiShaper(tag: string): Promise<void> {
  const downloads = join(source, ".stackanvil", "release-assets");
  await run("gh", ["release", "download", tag, "--repo", sourceRepository,
    "--pattern", "viafabricplus-bedrock-*-StackAnvil*.jar", "--dir", downloads]);
  const jar = (await readdir(downloads)).find((name) => name.endsWith(".jar"));
  if (!jar) throw new Error(`No ViaFabricPlus Bedrock add-on JAR in ${tag}`);
  const resources = join(source, ".stackanvil", "tools", "oreui-shaper-resources");
  await mkdir(resources, { recursive: true });
  await run("unzip", ["-q", join(downloads, jar), "assets/viafabricplus-bedrock/oreui-shaper/*", "-d", resources]);
  await rm(downloads, { recursive: true, force: true });
}

function javaHome(version: string): string {
  const path = process.env[`JAVA_HOME_${version}_X64`] ?? process.env[`STACKANVIL_JAVA_${version}`];
  if (!path || !existsSync(join(path, "bin", "java"))) {
    throw new Error(`Java ${version} is missing. Set JAVA_HOME_${version}_X64 or STACKANVIL_JAVA_${version}.`);
  }
  return path;
}

function indexHtml(tag: string): string {
  const rows = projects.map(({ id, name }) => `          <tr><td><a href="${id}/index.html">${name}</a></td><td><code>${id}</code></td></tr>`).join("\n");
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="light">
    <title>StackAnvil Javadocs</title>
    <style>
      :root { color: #252823; background: #f7f7f3; font: 16px/1.55 system-ui, sans-serif; }
      * { box-sizing: border-box; }
      body { margin: 0; }
      main { max-width: 760px; margin: 0 auto; padding: 48px 24px 80px; }
      header { display: flex; align-items: center; gap: 16px; padding-bottom: 24px; border-bottom: 2px solid #252823; }
      header img { width: 54px; height: 54px; }
      h1 { margin: 0; font-size: clamp(1.8rem, 4vw, 2.6rem); line-height: 1.1; letter-spacing: -.035em; }
      h2 { margin: 38px 0 10px; font-size: 1.2rem; }
      p { max-width: 64ch; }
      code { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; }
      table { width: 100%; border-collapse: collapse; }
      th, td { padding: 10px 8px; border-bottom: 1px solid #d5d8d0; text-align: left; vertical-align: top; }
      th { font-size: .85rem; }
      a { color: #a34112; text-underline-offset: 3px; }
      a:hover { color: #762b0b; }
      a:focus-visible { outline: 2px solid #a34112; outline-offset: 3px; }
      footer { margin-top: 42px; padding-top: 16px; border-top: 1px solid #d5d8d0; color: #52564f; font-size: .9rem; }
      @media (max-width: 540px) { main { padding-top: 28px; } th, td { overflow-wrap: anywhere; } }
    </style>
  </head>
  <body>
    <main>
      <header>
        <img src="logo.png" alt="StackAnvil logo" width="54" height="54">
        <h1>StackAnvil Javadocs</h1>
      </header>
      <p>API documentation for the four fully patched projects in <a href="https://github.com/${sourceRepository}/releases/tag/${tag}">${tag}</a>.</p>
      <h2>Projects</h2>
      <table>
        <thead><tr><th>Project</th><th>Source folder</th></tr></thead>
        <tbody>
${rows}
        </tbody>
      </table>
      <footer>Generated from the release source. See the <a href="https://github.com/${sourceRepository}">patch stack</a> or <a href="https://stackanvil-maven.pistonmaster.net/">Maven repository</a>.</footer>
    </main>
  </body>
</html>
`;
}

function stringField(json: string, field: string, label: string): string {
  const value: unknown = JSON.parse(json);
  if (typeof value === "object" && value !== null) {
    const fieldValue: unknown = Reflect.get(value, field);
    if (typeof fieldValue === "string") return fieldValue;
  }
  throw new Error(`${label} has no string "${field}" field`);
}

async function builtVersion(sourceDir: string, target: string): Promise<string> {
  const manifest = join(sourceDir, "dist", target, "manifest.json");
  const coordinates = stringField(await readFile(manifest, "utf8"), "coordinates", manifest);
  const [group, artifact, version, extra] = coordinates.split(":");
  if (!group || !artifact || !version || extra !== undefined) throw new Error(`Invalid Maven coordinates in ${manifest}`);
  return version;
}

export async function dependencyArgs(sourceDir: string): Promise<string[]> {
  const pin = join(sourceDir, "libdatachannel.json");
  return [
    `-PstackanvilMavenRepo=${join(sourceDir, ".stackanvil", "maven")}`,
    `-PstackanvilCubeConverterVersion=${await builtVersion(sourceDir, "cubeconverter")}`,
    `-PstackanvilViaBedrockVersion=${await builtVersion(sourceDir, "viabedrock")}`,
    `-PstackanvilViaFabricPlusVersion=${await builtVersion(sourceDir, "viafabricplus")}`,
    `-PstackanvilLibDataChannelVersion=${stringField(await readFile(pin, "utf8"), "version", pin)}`,
  ];
}

interface ReleaseBuild {
  prepareBuildInputs: (projectIds: string[], targets: unknown, repository: string) =>
    Promise<ReadonlyMap<string, { gradleArguments: string[] }>>;
}

interface ReleaseModel {
  getTargets: (repository: string) => Promise<unknown>;
}

function isReleaseBuild(value: unknown): value is ReleaseBuild {
  return typeof value === "object" && value !== null
    && "prepareBuildInputs" in value && typeof value.prepareBuildInputs === "function";
}

function isReleaseModel(value: unknown): value is ReleaseModel {
  return typeof value === "object" && value !== null
    && "getTargets" in value && typeof value.getTargets === "function";
}

export async function javadocArgs(sourceDir: string): Promise<ReadonlyMap<string, string[]>> {
  const build: unknown = await import(join(sourceDir, "src", "build.ts"));
  const model: unknown = await import(join(sourceDir, "src", "model.ts"));
  if (!isReleaseBuild(build) || !isReleaseModel(model)) {
    throw new Error("The StackAnvil release does not expose its build inputs");
  }
  const dependencies = await dependencyArgs(sourceDir);
  // The release build resolves its Bedrock libraries through Gradle composite builds, not Maven.
  // Reuse its inputs so Javadoc gets the same included builds, assets and native resources.
  const inputs = await build.prepareBuildInputs(projects.map(({ id }) => id), await model.getTargets(sourceDir), sourceDir);
  return new Map(projects.map(({ id }) => {
    const input = inputs.get(id);
    if (!input) throw new Error(`Missing release build inputs for ${id}`);
    const args = ["./gradlew", "--no-daemon", ...dependencies, ...input.gradleArguments];
    if (id === "viaproxy" || id === "cubeconverter") {
      args.push("-I", join(root, "scripts", `${id}-javadoc.init.gradle`));
    }
    args.push(id === "cubeconverter" ? ":javadoc" : "javadoc");
    return [id, args];
  }));
}

async function publish(): Promise<void> {
  const tag = stringField(
    await capture("gh", ["release", "view", "--repo", sourceRepository, "--json", "tagName"]),
    "tagName",
    "gh release view output",
  );
  if (!/^stack-v\d+\.\d+\.\d+$/u.test(tag)) throw new Error(`Unexpected release tag: ${tag}`);
  const publishedTag = existsSync(publishedFile)
    ? stringField(await readFile(publishedFile, "utf8"), "tag", publishedFile)
    : undefined;
  if (publishedTag === tag && existsSync(join(site, "index.html"))
    && projects.every(({ id }) => existsSync(join(site, id, "index.html")))) {
    console.log(`${tag} is already published`);
    return;
  }

  await rm(source, { recursive: true, force: true });
  await rm(stage, { recursive: true, force: true });
  try {
    await run("git", ["clone", "--depth", "1", "--branch", tag, "--single-branch",
      `https://github.com/${sourceRepository}.git`, source]);
    await run("bun", ["install", "--frozen-lockfile"], source);
    await prepareOreUiShaper(tag);
    await run("bun", ["run", "build", "all"], source);
    const commands = await javadocArgs(source);
    await mkdir(stage, { recursive: true });
    for (const { id, java } of projects) {
      const args = commands.get(id);
      if (!args) throw new Error(`Missing Javadoc command for ${id}`);
      const home = javaHome(java);
      const dir = join(source, ".worktrees", id);
      await run("bash", args, dir, { ...process.env, JAVA_HOME: home, PATH: `${join(home, "bin")}:${process.env["PATH"] ?? ""}` });
      const docs = join(dir, "build", "docs", "javadoc");
      if (!existsSync(join(docs, "index.html"))) throw new Error(`No Javadocs generated for ${id}`);
      await cp(docs, join(stage, id), { recursive: true });
    }
    await copyFile(join(root, "logo.png"), join(stage, "logo.png"));
    await writeFile(join(stage, "index.html"), indexHtml(tag));
    await writeFile(join(stage, ".nojekyll"), "");
    await rm(site, { recursive: true, force: true });
    await rename(stage, site);
    await writeFile(publishedFile, `${JSON.stringify({ tag }, null, 2)}\n`);
    console.log(`Published Javadocs for ${tag}`);
  } finally {
    await rm(source, { recursive: true, force: true });
    await rm(stage, { recursive: true, force: true });
  }
}

if (import.meta.main) await publish();
