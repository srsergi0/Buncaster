import { mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";

export const audioExtension = /\.(mp3|flac|wav|m4a|aac|ogg|opus)$/i;
const limit = 100 * 1024 * 1024;

export async function storeAudioUpload(req: Request): Promise<
  { folder: string; paths: string[]; ignored: number } | { message: string; status: number }
> {
  if (!req.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data")) {
    return { message: "Se esperaba una carga de archivos.", status: 415 };
  }
  if (Number(req.headers.get("content-length")) > limit + 1024 * 1024) {
    return { message: "Cada carga admite hasta 100 MB.", status: 413 };
  }
  let form: FormData;
  try { form = await req.formData(); }
  catch { return { message: "No se pudo leer la carga de archivos.", status: 400 }; }
  const entries = form.getAll("files");
  const files = entries.filter((entry): entry is File => entry instanceof File && entry.size > 0 && audioExtension.test(entry.name));
  if (!files.length) return { message: "Selecciona al menos un archivo de audio compatible.", status: 400 };
  if (files.length > 250 || files.reduce((size, file) => size + file.size, 0) > limit) {
    return { message: "Cada carga admite hasta 250 archivos y 100 MB.", status: 413 };
  }

  const root = resolve("buncaster-uploads");
  await mkdir(root, { recursive: true });
  const staging = await mkdtemp(join(root, ".incoming-"));
  const folder = join(root, `audio-${crypto.randomUUID()}`);
  const paths: string[] = [];
  try {
    for (const [index, file] of files.entries()) {
      const filename = (file.name.split(/[/\\]/).at(-1) || "audio")
        .replace(/[\u0000-\u001f<>:"|?*]/g, "_")
        .replace(/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])\./i, "_$1.");
      const path = join(String(index + 1), filename);
      await Bun.write(join(staging, path), file);
      paths.push(join(folder, path));
    }
    await rename(staging, folder);
    return { folder, paths, ignored: entries.length - files.length };
  } finally {
    await rm(staging, { recursive: true, force: true }).catch(() => {});
  }
}
