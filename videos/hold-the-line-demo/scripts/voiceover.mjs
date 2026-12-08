// Generates one TTS clip per script line (Kokoro via `hyperframes tts`),
// speeds up lines that overrun their window, and mixes them onto the
// rendered video without re-rendering it.
// Usage: node scripts/voiceover.mjs [voice]   (env HF = path to hyperframes.mjs)
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const vo = join(root, "assets", "vo");
const voice = process.argv[2] || "am_michael";
const lines = JSON.parse(readFileSync(join(vo, "script.json"), "utf8"));
const HF = process.env.HF;

const dur = (f) =>
  parseFloat(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]).toString());

const tts = (text, out, speed) =>
  execFileSync("node", [HF, "tts", text, "--voice", voice, "--speed", String(speed), "--output", out], { stdio: "inherit" });

for (const l of lines) {
  const out = join(vo, `${voice}-${l.id}.wav`);
  const room = l.end - l.start;
  let speed = 1.0;
  if (!existsSync(out)) tts(l.text, out, speed);
  let d = dur(out);
  while (d > room && speed < 1.3) {
    speed = Math.min(1.3, +(speed * (d / room) + 0.02).toFixed(2));
    tts(l.text, out, speed);
    d = dur(out);
  }
  l.file = out;
  console.log(`${l.id} ${d.toFixed(2)}s / ${room.toFixed(2)}s room, speed ${speed}${d > room ? "  OVERRUN" : ""}`);
}

const video = join(root, "renders", "video.mp4");
const final = join(root, "renders", `video-vo-${voice}.mp4`);
const args = ["-y", "-i", video];
lines.forEach((l) => args.push("-i", l.file));
const parts = lines.map((l, i) => `[${i + 1}:a]aresample=48000,adelay=${Math.round(l.start * 1000)}:all=1[a${i}]`);
const mix = `${lines.map((_, i) => `[a${i}]`).join("")}amix=inputs=${lines.length}:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=11[vo]`;
args.push(
  "-filter_complex", [...parts, mix].join(";"),
  "-map", "0:v", "-map", "[vo]",
  "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", final,
);
execFileSync("ffmpeg", args, { stdio: "inherit" });
console.log(final);
