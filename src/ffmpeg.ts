import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

const filename = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
const installedFFmpeg = join(dirname(process.execPath), "ffmpeg-bin", filename);

export const ffmpegExecutable = existsSync(installedFFmpeg) ? installedFFmpeg : "ffmpeg";
