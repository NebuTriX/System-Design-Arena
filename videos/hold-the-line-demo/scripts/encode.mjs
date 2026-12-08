// Turns each screencast frame folder in capture/raw into a 30 fps H.264 clip in assets/clips,
// holding every frame for as long as Chrome actually showed it.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FFMPEG = process.env.FFMPEG ?? 'ffmpeg';
const RAW = join(process.cwd(), 'capture', 'raw');
const OUT = join(process.cwd(), 'assets', 'clips');
mkdirSync(OUT, { recursive: true });

for (const name of readdirSync(RAW)) {
  const dir = join(RAW, name);
  if (!statSync(dir).isDirectory()) continue;
  const frames = JSON.parse(readFileSync(join(dir, 'frames.json'), 'utf8'));
  const lines = [];
  frames.forEach((f, i) => {
    const next = frames[i + 1]?.t ?? f.t + 0.5;
    lines.push(`file '${join(dir, f.file).replace(/\\/g, '/')}'`, `duration ${Math.max(next - f.t, 0.001).toFixed(4)}`);
  });
  lines.push(`file '${join(dir, frames.at(-1).file).replace(/\\/g, '/')}'`);
  const list = join(dir, 'concat.txt');
  writeFileSync(list, lines.join('\n'));
  const out = join(OUT, name + '.mp4');
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-vf', 'fps=30,scale=780:-2:flags=lanczos,format=yuv420p', '-c:v', 'libx264', '-crf', '16', '-preset', 'slow', '-movflags', '+faststart', out]);
  console.log('clip', name, frames.at(-1).t.toFixed(2) + 's');
}
