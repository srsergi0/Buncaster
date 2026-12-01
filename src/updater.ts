import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { chmod, mkdir, mkdtemp, readdir, rename, rm, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";

const repository = "srsergi0/Buncaster";
const releasesUrl = `https://github.com/${repository}/releases`;
const versionPattern = /^v\d+\.\d+\.\d+$/;
const platforms = new Set([
  "linux-x64", "linux-arm64", "linux-x64-musl", "linux-arm64-musl",
  "macos-x64", "macos-arm64", "windows-x64", "windows-arm64", "termux",
]);
const publicFiles = ["index.html", "app.js", "moq-player.js", "moq-demo.html"];

function compareVersions(a: string, b: string): number {
  const left = a.slice(1).split(".").map(Number);
  const right = b.slice(1).split(".").map(Number);
  return left[0]! - right[0]! || left[1]! - right[1]! || left[2]! - right[2]!;
}

async function latestVersion(): Promise<string> {
  const response = await fetch(`${releasesUrl}/latest`, {
    method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(3500),
  });
  const location = response.headers.get("location");
  if (response.status < 300 || response.status >= 400 || !location) throw new Error("GitHub no respondió con una versión");
  const url = new URL(location, releasesUrl);
  const version = url.pathname.split("/").at(-1) ?? "";
  if (url.href !== `${releasesUrl}/tag/${version}` || !versionPattern.test(version)) {
    throw new Error("GitHub no publicó una versión estable");
  }
  return version;
}

async function downloadAsset(version: string, name: string, digest: string | undefined, path: string) {
  if (!digest || !/^sha256:[a-f0-9]{64}$/i.test(digest)) throw new Error(`Falta la huella SHA-256 de ${name}`);
  const response = await fetch(`${releasesUrl}/download/${version}/${name}`, {
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok || !response.body) throw new Error(`No se pudo descargar ${name} (${response.status})`);
  await Bun.write(path, response);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  if (`sha256:${hash.digest("hex")}` !== digest.toLowerCase()) throw new Error(`Huella incorrecta para ${name}`);
}

async function stageDesktop(version: string, platform: string, stage: string, executable: string) {
  const response = await fetch(`https://api.github.com/repos/${repository}/releases/tags/${version}`, {
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error(`No se pudo consultar la publicación (${response.status})`);
  const release = await response.json() as { tag_name: string; assets: { name: string; digest?: string }[] };
  if (release.tag_name !== version) throw new Error("La versión publicada no coincide");
  const binaryName = `bunradio-${platform}${platform.startsWith("windows-") ? ".exe" : ""}`;
  const archiveName = "bunradio-public.tar.gz";
  const archive = join(stage, archiveName);
  const digest = (name: string) => release.assets.find(asset => asset.name === name)?.digest;
  await downloadAsset(version, binaryName, digest(binaryName), executable);
  await downloadAsset(version, archiveName, digest(archiveName), archive);
  const tar = Bun.spawnSync(["tar", "-xzf", archive, "-C", stage, ...publicFiles.map(file => `public/${file}`)]);
  if (tar.exitCode !== 0) throw new Error("No se pudo extraer el panel web");
  for (const file of publicFiles) {
    if (!(await Bun.file(join(stage, "public", file)).exists())) throw new Error(`Falta ${file}`);
  }
  await unlink(archive);
  if (process.platform !== "win32") await chmod(executable, 0o755);
}

async function stageTermux(version: string, stage: string) {
  const clone = Bun.spawn(["git", "clone", "--quiet", "--depth", "1", "--branch", version,
    `https://github.com/${repository}.git`, stage], { stderr: "inherit" });
  if (await clone.exited !== 0) throw new Error("No se pudo descargar el código para Termux");
  const install = Bun.spawn([process.execPath, "install", "--frozen-lockfile"], { cwd: stage, stderr: "inherit" });
  if (await install.exited !== 0) throw new Error("No se pudieron instalar las dependencias de Termux");
}

export async function selectInstalledRelease(args: string[]): Promise<string | undefined> {
  if (process.env.BUNCASTER_ACTIVE_RELEASE) return process.env.BUNCASTER_ACTIVE_RELEASE;

  const root = process.env.BUNCASTER_INSTALL_ROOT || dirname(process.execPath);
  const marker = Bun.file(join(root, ".buncaster-release"));
  if (!(await marker.exists())) return undefined;
  const [baseline = "", platform = ""] = (await marker.text()).trim().split(/\r?\n/);
  if (!versionPattern.test(baseline) || !platforms.has(platform)) return undefined;

  const termux = platform === "termux";
  const entry = termux ? join("src", "cli.ts") : platform.startsWith("windows-") ? "buncaster.exe" : "buncaster";
  const versions = join(root, "releases");
  const entryPath = (version: string) => join(versions, version, entry);
  let selected = baseline;

  try {
    await mkdir(versions, { recursive: true });
    const installed = (await readdir(versions)).filter(version => versionPattern.test(version));
    for (const version of installed) {
      if (compareVersions(version, selected) > 0 && await Bun.file(entryPath(version)).exists()) selected = version;
    }

    const latest = await latestVersion();
    if (compareVersions(latest, selected) > 0) {
      console.error(`Actualizando Buncaster de ${selected} a ${latest}...`);
      const stage = await mkdtemp(join(versions, ".incoming-"));
      try {
        if (termux) await stageTermux(latest, stage);
        else await stageDesktop(latest, platform, stage, join(stage, entry));
        await rename(stage, join(versions, latest)).catch(error => {
          if (!["EEXIST", "ENOTEMPTY", "EPERM"].includes(error.code)) throw error;
        });
        if (!(await Bun.file(entryPath(latest)).exists())) throw new Error("La actualización no se pudo activar");
        selected = latest;
      } finally {
        await rm(stage, { recursive: true, force: true }).catch(() => {});
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`No se pudo actualizar Buncaster. Se usará ${selected}. (${message})`);
  }

  if (selected !== baseline) {
    const command = termux ? [process.execPath, entryPath(selected)] : [entryPath(selected)];
    try {
      const child = Bun.spawn([...command, ...args], {
        stdin: "inherit", stdout: "inherit", stderr: "inherit",
        env: { ...process.env, BUNCASTER_ACTIVE_RELEASE: selected, BUNCASTER_INSTALL_ROOT: root },
      });
      process.exit(await child.exited);
    } catch {
      console.error(`No se pudo iniciar Buncaster ${selected}. Se usará ${baseline}.`);
    }
  }
  return baseline;
}
