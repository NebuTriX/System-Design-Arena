// Drives the local Hold the Line build (pnpm --filter @arena/reddit local, :5174)
// at phone size and saves stills plus screencast frame folders for the demo video.
// Usage: node scripts/capture.mjs <step> [player]
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const puppeteer = require(process.env.PPTR);
const OUT = join(process.cwd(), 'capture', 'raw');
mkdirSync(OUT, { recursive: true });
const BASE = 'http://localhost:5174';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--hide-scrollbars', '--force-color-profile=srgb'],
});

async function open(path, h = 844) {
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: h, deviceScaleFactor: 2, isMobile: true, hasTouch: false });
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
  await page.goto(BASE + path, { waitUntil: 'networkidle0' });
  await sleep(900);
  return page;
}
const shot = async (page, name) => {
  await page.screenshot({ path: join(OUT, name + '.png') });
  console.log('shot', name);
};
// Screencast: grab frames as fast as Chrome gives them for ms milliseconds.
async function film(page, name, ms, during) {
  if (process.env.NOFILM) return during?.();
  const dir = join(OUT, name);
  mkdirSync(dir, { recursive: true });
  const cdp = await page.createCDPSession();
  const frames = [];
  cdp.on('Page.screencastFrame', async (f) => {
    frames.push({ t: f.metadata.timestamp, data: f.data });
    await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1, maxWidth: 780, maxHeight: 1688 });
  const t0 = Date.now();
  if (during) await during();
  while (Date.now() - t0 < ms) await sleep(50);
  await cdp.send('Page.stopScreencast');
  const start = frames[0]?.t ?? 0;
  const index = frames.map((f, i) => {
    const file = String(i).padStart(4, '0') + '.png';
    writeFileSync(join(dir, file), Buffer.from(f.data, 'base64'));
    return { file, t: +(f.t - start).toFixed(3) };
  });
  writeFileSync(join(dir, 'frames.json'), JSON.stringify(index));
  console.log('film', name, index.length, 'frames over', index.at(-1)?.t, 's');
}
const click = async (page, label) => {
  const el = await page.waitForSelector(`[aria-label^="${label}"], ::-p-text(${label})`, { timeout: 8000 });
  await el.click();
};
const labels = (page) => page.$$eval('button', (bs) => bs.map((b) => b.getAttribute('aria-label') || b.textContent.trim()));
const text = (page) => page.$eval('body', (b) => b.innerText);

const step = process.argv[2];
const who = process.argv[3] ?? 'demo' + Date.now().toString(36);
try {
  if (step === 'probe') {
    const page = await open(`/game.html?as=${who}`);
    console.log(await labels(page));
  }
  if (step === 'splash') {
    const page = await open(`/splash.html?as=${who}`, 600);
    await shot(page, '01-splash');
    await film(page, '01-splash-loop', 7000);
  }
  if (step === 'game') {
    const designs = (process.env.DESIGNS ?? '').split(';').filter(Boolean).map((d) => d.split(','));
    const page = await open(`/game.html?as=${who}${process.env.QS ?? ''}`);
    await shot(page, '02-tips');
    if ((await labels(page)).includes('Skip')) await click(page, 'Skip');
    await sleep(500);
    await shot(page, '02-build-start');
    await click(page, 'Challenge');
    await sleep(500);
    await shot(page, '03-challenge');
    await click(page, 'Got it');
    await sleep(400);
    let n = 0;
    for (const parts of designs) {
      n++;
      for (const p of parts) {
        await click(page, p);
        await sleep(450);
        if (p === parts[0]) await shot(page, `04-run${n}-first-part`);
      }
      await shot(page, `04-run${n}-built`);
      await film(page, `05-run${n}-replay`, 16000, () => click(page, 'Hold the line'));
      await page.waitForFunction(() => !document.body.innerText.includes('Skip to result'), { timeout: 30000 }).catch(() => {});
      await sleep(2500);
      await shot(page, `06-run${n}-result`);
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await sleep(500);
      await shot(page, `06-run${n}-result-bottom`);
      await page.evaluate(() => window.scrollTo(0, 0));
      console.log('--- run', n, '\n' + (await text(page)).slice(0, 900));
      if (n < designs.length) {
        await click(page, 'Tweak and try again');
        await sleep(700);
        await shot(page, `07-run${n + 1}-coach`);
      }
    }
  }
  if (step === 'practice') {
    const day = process.argv[4] ?? '11';
    const card = await open(`/splash.html?as=${who}&post=${day}`, 600);
    await shot(card, '08-old-post-card');
    const page = await open(`/game.html?as=${who}&post=${day}`);
    await shot(page, '09-practice-build');
  }
} finally {
  await browser.close();
}

