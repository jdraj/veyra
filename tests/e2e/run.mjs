// End-to-end checks in a real Chromium: audio timing (rendered offline with the
// real engine), transport, undo, MIDI from a simulated MPK mini, MIDI Learn,
// and saving. Run `npm run build:web` first. Screenshots go to test-results/.
import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

mkdirSync('test-results', { recursive: true });
const server = await preview({ preview: { port: 4173, strictPort: true } });
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, acceptDownloads: true });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

// A fake MPK mini MK3, plugged in through the Web MIDI API.
await page.addInitScript(() => {
  const input = { id: 'fake-mpk', name: 'MPK mini 3', manufacturer: 'AKAI', state: 'connected', type: 'input', onmidimessage: null };
  const access = { inputs: new Map([[input.id, input]]), outputs: new Map(), onstatechange: null, sysexEnabled: false };
  Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () => access });
  window.__midiSend = (bytes) => input.onmidimessage?.({ data: new Uint8Array(bytes) });
});

const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push(['PASS', name]);
  } catch (e) {
    results.push(['FAIL', name, e.message.split('\n').slice(0, 4).join(' | ')]);
  }
}

await page.goto(url);
await page.getByTestId('start-audio').click();
await page.waitForFunction(() => !document.querySelector('.start-overlay'));
await page.waitForTimeout(300);

await check('metronome clicks land on the exact sample (120 BPM, 4/4, 48 kHz)', async () => {
  const onsets = await page.evaluate(async () => {
    const v = window.__veyra;
    const p = v.createDefaultProject();
    p.loop.enabled = false;
    const buf = await v.renderOffline(p, { seconds: 4, sampleRate: 48000, metronome: true, kit: v.kit });
    const d = buf.getChannelData(0);
    const out = [];
    let quiet = 1e9;
    for (let i = 0; i < d.length; i++) {
      if (Math.abs(d[i]) > 0.02 && quiet > 480) out.push(i);
      quiet = Math.abs(d[i]) > 0.02 ? 0 : quiet + 1;
    }
    return out;
  });
  // A click starts at zero amplitude, so it crosses the threshold a few samples in.
  const expected = [0, 1, 2, 3, 4, 5, 6, 7].map((b) => b * 24000);
  assert.equal(onsets.length, expected.length, `found ${onsets.length} clicks`);
  onsets.forEach((o, i) => assert.ok(o - expected[i] >= 0 && o - expected[i] < 8, `click ${i} at sample ${o}, expected ${expected[i]}`));
});

await check('timing stays exact at 97 BPM in 7/8 with a 1-bar loop', async () => {
  const onsets = await page.evaluate(async () => {
    const v = window.__veyra;
    const p = v.createDefaultProject();
    p.tempo = 97;
    p.timeSignature = { numerator: 7, denominator: 8 };
    p.loop = { enabled: true, start: 0, end: 960 * 3.5 };
    const buf = await v.renderOffline(p, { seconds: 6, sampleRate: 44100, metronome: true, kit: v.kit });
    const d = buf.getChannelData(0);
    const out = [];
    let quiet = 1e9;
    for (let i = 0; i < d.length; i++) {
      if (Math.abs(d[i]) > 0.02 && quiet > 441) out.push(i);
      quiet = Math.abs(d[i]) > 0.02 ? 0 : quiet + 1;
    }
    return out;
  });
  const eighth = (60 / 97 / 2) * 44100;
  onsets.forEach((o, i) => assert.ok(Math.abs(o - i * eighth) < 9, `click ${i} at ${o}, expected ${(i * eighth).toFixed(1)}`));
  assert.ok(onsets.length >= 18, `only ${onsets.length} clicks`);
});

await check('play moves the playhead; stop returns to the start', async () => {
  await page.keyboard.press('Space');
  await page.waitForTimeout(1200);
  const pos = await page.getByTestId('position').locator('.bars').textContent();
  assert.notEqual(pos, '1.1.1');
  await page.screenshot({ path: 'test-results/playing.png' });
  await page.keyboard.press('Space');
  await page.waitForTimeout(100);
  assert.equal(await page.getByTestId('position').locator('.bars').textContent(), '1.1.1');
});

await check('tempo can be typed and undone', async () => {
  const input = page.getByLabel('Tempo');
  await input.fill('140');
  await input.press('Enter');
  assert.equal(await page.evaluate(() => window.__veyra.history.get().tempo), 140);
  await page.locator('body').click({ position: { x: 700, y: 300 } });
  await page.keyboard.press('Control+z');
  assert.equal(await page.evaluate(() => window.__veyra.history.get().tempo), 120);
  await page.waitForFunction(() => document.querySelector('[aria-label="Tempo"]').value === '120', null, { timeout: 1000 });
});

await check('the MPK mini is detected with its profile', async () => {
  await page.getByRole('tab', { name: 'MIDI' }).click();
  const row = page.getByTestId('midi-device');
  await row.waitFor();
  assert.match(await row.textContent(), /MPK mini 3.*Akai MPK mini MK3/);
  await page.screenshot({ path: 'test-results/midi.png' });
  await page.getByRole('tab', { name: 'Instruments' }).click();
});

await check('MPK pad 1 plays the kick and lights the pad', async () => {
  await page.evaluate(() => window.__midiSend([0x99, 36, 127]));
  await page.locator('[data-testid="pad-1"].hit').waitFor({ timeout: 1000 });
  const level = await page.waitForFunction(() => (window.__veyra.engine.meters().channels.drums > 0.05 ? window.__veyra.engine.meters().channels.drums : 0), null, { timeout: 2000 });
  assert.ok((await level.jsonValue()) > 0.05);
});

await check('MPK keys play the synth', async () => {
  await page.evaluate(() => window.__midiSend([0x90, 60, 100]));
  await page.locator('.key-white.on').first().waitFor({ timeout: 1000 });
  const level = await page.waitForFunction(() => window.__veyra.engine.meters().channels.synth > 0.01, null, { timeout: 2000 });
  assert.ok(await level.jsonValue());
  await page.evaluate(() => window.__midiSend([0x80, 60, 0]));
});

await check('K8 controls master volume, and the change can be undone', async () => {
  await page.evaluate(() => window.__midiSend([0xb0, 77, 0]));
  assert.equal(await page.evaluate(() => window.__veyra.history.get().master.volume), 0);
  await page.keyboard.press('Control+z');
  assert.equal(await page.evaluate(() => window.__veyra.history.get().master.volume), 0.8);
});

await check('MIDI Learn: right-click a knob, move a hardware knob, it controls it', async () => {
  const knob = page.locator('[data-target="synth:synth.cutoff"]');
  await knob.click({ button: 'right' });
  await page.getByRole('menuitem', { name: /MIDI Learn/ }).click();
  await page.evaluate(() => window.__midiSend([0xb0, 20, 0]));
  await page.evaluate(() => window.__midiSend([0xb0, 20, 127]));
  assert.equal(await knob.getAttribute('aria-valuenow'), '100');
  await page.evaluate(() => window.__midiSend([0xb0, 20, 0]));
  assert.equal(await knob.getAttribute('aria-valuenow'), '0');
  await page.screenshot({ path: 'test-results/instruments.png' });
});

await check('save downloads a project file that opens again', async () => {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
  assert.equal(dl.suggestedFilename(), 'Untitled.veyra');
  const path = 'test-results/saved.veyra';
  await dl.saveAs(path);
  const saved = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(saved.format, 'veyra-project');
  await page.evaluate(() => window.__veyra.history.apply('x', (p) => { p.tempo = 99; }));
  page.once('dialog', (d) => d.accept());
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Control+o')]);
  await chooser.setFiles(path);
  await page.waitForFunction(() => window.__veyra.history.get().tempo === 120);
});

await check('loop region can be drawn on the timeline', async () => {
  const tl = page.getByTestId('timeline');
  const box = await tl.boundingBox();
  await page.mouse.move(box.x + 140, box.y + 29);
  await page.mouse.down();
  await page.mouse.move(box.x + 400, box.y + 29, { steps: 6 });
  await page.mouse.up();
  const loop = await page.evaluate(() => window.__veyra.history.get().loop);
  assert.ok(loop.enabled && loop.end > loop.start && loop.start % 960 === 0, JSON.stringify(loop));
  await page.screenshot({ path: 'test-results/loop.png' });
});

await check('no errors in the console', async () => {
  assert.deepEqual(errors, []);
});

await browser.close();
server.httpServer.close();
for (const r of results) console.log(r.join('  '));
const failed = results.filter((r) => r[0] === 'FAIL').length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
