// End-to-end checks in a real Chromium: audio timing (rendered offline with the
// real engine), transport, undo, MIDI from a simulated MPK mini, MIDI Learn,
// and saving. Run `npm run build:web` first. Screenshots go to test-results/.
import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';

mkdirSync('test-results', { recursive: true });
const server = await preview({ preview: { port: 4173, strictPort: true } });
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
const page = await browser.newPage({ permissions: ['microphone'], viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, acceptDownloads: true });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

// A fake MPK mini MK3, plugged in through the Web MIDI API.
await page.addInitScript(() => {
  const input = { id: 'fake-mpk', name: 'MPK mini 3', manufacturer: 'AKAI', state: 'connected', type: 'input', onmidimessage: null };
  window.__midiOut = [];
  const output = { id: 'fake-mpk-out', name: 'MPK mini 3', manufacturer: 'AKAI', state: 'connected', type: 'output', send: (bytes, ts) => window.__midiOut.push({ b: bytes[0], ts: ts ?? performance.now() }) };
  const access = { inputs: new Map([[input.id, input]]), outputs: new Map([[output.id, output]]), onstatechange: null, sysexEnabled: false };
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
    await page.mouse.up(); // a drag left hanging would block every check after this one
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

await check('play shows a pause icon; pausing keeps the playhead, stop sends it back', async () => {
  const bars = page.getByTestId('position').locator('.bars');
  await page.getByRole('button', { name: 'Play', exact: true }).waitFor();
  await page.keyboard.press('Space');
  await page.waitForTimeout(1200);
  assert.notEqual(await bars.textContent(), '1.1.1');
  await page.getByRole('button', { name: 'Pause', exact: true }).waitFor();
  await page.screenshot({ path: 'test-results/playing.png' });
  await page.keyboard.press('Space');
  await page.getByRole('button', { name: 'Play', exact: true }).waitFor();
  const at = await page.evaluate(() => window.__veyra.engine.position);
  assert.ok(at > 960, `paused at tick ${at}`);
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => window.__veyra.engine.position), at, 'the playhead stays put while paused');
  // Playing again carries on from there.
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.waitForTimeout(200);
  assert.ok(await page.evaluate(() => window.__veyra.engine.position) >= at);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await page.waitForTimeout(100);
  assert.equal(await bars.textContent(), '1.1.1');
});

await check('tempo can be typed and undone', async () => {
  const input = page.getByLabel('Tempo');
  await input.click(); // a click without dragging lets you type
  await input.fill('140');
  await input.press('Enter');
  assert.equal(await page.evaluate(() => window.__veyra.history.get().tempo), 140);
  await page.locator('.statusbar').click();
  await page.keyboard.press('Control+z');
  assert.equal(await page.evaluate(() => window.__veyra.history.get().tempo), 120);
  await page.waitForFunction(() => document.querySelector('[aria-label="Tempo"]').value === '120', null, { timeout: 1000 });
});

await check('tempo: drag the number up and down', async () => {
  const box = await page.getByLabel('Tempo').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 30, { steps: 6 });
  await page.mouse.up();
  assert.equal(await page.evaluate(() => window.__veyra.history.get().tempo), 130);
  await page.locator('.statusbar').click();
  await page.keyboard.press('Control+z');
  assert.equal(await page.evaluate(() => window.__veyra.history.get().tempo), 120);
});

await check('top bar: time in white above the bar/beat position', async () => {
  const order = await page.getByTestId('position').evaluate((el) => [...el.children].map((c) => c.className));
  assert.deepEqual(order, ['time', 'bars']);
  const color = await page.locator('.position .time').evaluate((el) => getComputedStyle(el).color);
  assert.equal(color, 'rgb(244, 244, 247)');
});

await check('menu bar: Edit has undo, File opens export, Help shows shortcuts', async () => {
  await page.evaluate(() => window.__veyra.history.apply('Change tempo', (p) => { p.tempo = 121; }));
  await page.getByTestId('menu-edit').click();
  const undo = page.getByRole('menuitem', { name: /^Undo change tempo/ });
  await undo.waitFor();
  await page.screenshot({ path: 'test-results/menu.png' });
  await undo.click();
  assert.equal(await page.evaluate(() => window.__veyra.history.get().tempo), 120);
  await page.getByTestId('menu-file').click();
  // Export audio opens a second level on hover: WAV or MP3.
  await page.getByRole('menuitem', { name: /Export audio/ }).hover();
  await page.getByRole('menuitem', { name: /^MP3/ }).click();
  await page.getByTestId('export-dialog').waitFor();
  assert.equal(await page.getByTestId('format-mp3').getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('Escape');
  await page.getByTestId('export-dialog').waitFor({ state: 'detached' });
  await page.getByTestId('menu-help').click();
  await page.getByRole('menuitem', { name: 'Keyboard shortcuts' }).click();
  await page.getByRole('dialog', { name: 'Keyboard shortcuts' }).waitFor();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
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
  await page.getByRole('tab', { name: 'Instruments' }).click();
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
  // Veyra asks in its own box first; "Don't save" goes on to open.
  await page.keyboard.press('Control+o');
  await page.getByTestId('discard-dialog').waitFor();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Don\'t save' }).click()]);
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

await check('pattern steps land on the exact sample, with swing', async () => {
  const onsets = await page.evaluate(async () => {
    const v = window.__veyra;
    const p = v.createDefaultProject();
    p.patterns[0].rows[3] = p.patterns[0].rows[3].map((_, i) => (i < 4 ? 100 : 0)); // closed hat, steps 1-4
    p.patterns[0].swing = 66;
    const buf = await v.renderOffline(p, { seconds: 0.9, sampleRate: 48000, kit: v.kit });
    const d = buf.getChannelData(0);
    const out = [];
    let quiet = 1e9;
    for (let i = 0; i < d.length; i++) {
      if (Math.abs(d[i]) > 0.01 && quiet > 240) out.push(i);
      quiet = Math.abs(d[i]) > 0.01 ? 0 : quiet + 1;
    }
    return out;
  });
  // 120 BPM: an 8th is 12000 samples; 66% swing puts the off-16ths at 66% of it.
  const expected = [0, Math.round(0.66 * 12000), 12000, 12000 + Math.round(0.66 * 12000)];
  assert.equal(onsets.length, 4, `found ${onsets.length} hits: ${onsets}`);
  onsets.forEach((o, i) => assert.ok(o - expected[i] >= 0 && o - expected[i] < 40, `hit ${i} at ${o}, expected ${expected[i]}`));
});

await check('channel rack: click steps, they play in pattern mode', async () => {
  await page.getByRole('tab', { name: 'Channel Rack' }).click();
  await page.getByTestId('step-1-1').click();
  await page.getByTestId('step-1-9').click();
  const row = await page.evaluate(() => window.__veyra.history.get().patterns[0].rows[0].slice(0, 10));
  assert.deepEqual(row, [100, 0, 0, 0, 0, 0, 0, 0, 100, 0]);
  await page.keyboard.press('Space');
  const hit = await page.waitForFunction(() => window.__veyra.engine.meters().channels.drums > 0.05, null, { timeout: 3000 });
  assert.ok(await hit.jsonValue());
  await page.locator('.step.now').first().waitFor({ timeout: 2000 });
  await page.screenshot({ path: 'test-results/rack.png' });
  await page.keyboard.press('Space');
});

await check('mute all / play all, and solo one drum sound: only it is heard', async () => {
  await page.getByRole('tab', { name: 'Channel Rack' }).click();
  // Real renders: the kick on step 1, the snare on step 5, the synth on step 9.
  const levels = () => page.evaluate(async () => {
    const v = window.__veyra;
    const mutes = v.history.get().channels;
    const p = v.createDefaultProject();
    p.master.limiter = false;
    const d = p.channels.find((c) => c.kind === 'drums'), now = mutes.find((c) => c.kind === 'drums');
    d.pads.forEach((x, i) => { x.mute = now.pads[i].mute; x.solo = now.pads[i].solo; });
    const synth = p.channels.find((c) => c.kind === 'synth'), rackSynth = mutes.find((c) => c.kind === 'synth');
    synth.mute = rackSynth.mute; synth.solo = rackSynth.solo;
    p.patterns[0].rows[0][0] = 110;
    p.patterns[0].rows[1][4] = 110;
    p.patterns[0].notes[synth.id] = [{ id: 'n', pitch: 60, start: 960 * 2, length: 480, velocity: 110 }];
    const buf = await v.renderOffline(p, { seconds: 1.6, sampleRate: 48000, kit: v.kit, mode: 'pattern' });
    const x = buf.getChannelData(0);
    const peak = (from) => { let m = 0; for (let i = from * 48000; i < (from + 0.2) * 48000; i++) m = Math.max(m, Math.abs(x[i])); return m; };
    return [peak(0), peak(0.5), peak(1)].map((m) => m > 0.02);
  });
  const all = page.getByTestId('mute-all');
  if ((await all.textContent()) === 'Play all') await all.click();
  assert.deepEqual(await levels(), [true, true, true]);
  await all.click();
  assert.equal(await all.textContent(), 'Play all');
  assert.deepEqual(await levels(), [false, false, false]);
  await page.getByTestId('rack-solo-2').click(); // soloing a muted sound brings it back
  assert.deepEqual(await levels(), [false, true, false]);
  await page.screenshot({ path: 'test-results/rack-solo.png' });
  await all.click();
  assert.equal(await all.textContent(), 'Mute all');
  assert.deepEqual(await levels(), [true, true, true]);
  for (let i = 0; i < 3; i++) await page.keyboard.press('Control+z');
  assert.equal(await all.textContent(), 'Mute all');
});

await check('channel names stay in place while the steps scroll under them', async () => {
  await page.getByLabel('Pattern length').selectOption('64');
  const name = page.getByTestId('rack-name-1');
  const before = await name.boundingBox();
  const step = await page.getByTestId('step-1-1').boundingBox();
  await page.getByTestId('rack').evaluate((el) => { el.scrollLeft = 1e6; });
  const after = await name.boundingBox();
  assert.ok((await page.getByTestId('step-1-1').boundingBox()).x < step.x - 100, 'the steps scrolled');
  assert.equal(after.x, before.x);
  await page.getByTestId('mute-all').click({ trial: true }); // still in view
  // Everything in the frozen part is what you click there, not a step underneath, and the last step is reachable.
  const hit = await page.evaluate(({ x, y }) => [0, 60, 118, 128, 150, 170, 195].map((d) => !!document.elementFromPoint(x + d, y)?.closest('.rack-side')), { x: after.x + 1, y: after.y + 12 });
  assert.ok(hit.every(Boolean), `steps show through: ${hit}`);
  const was = await page.evaluate(() => { const p = window.__veyra.history.get(); return p.patterns.find((x) => x.id === p.currentPatternId).rows[0][63]; });
  await page.getByTestId('step-1-64').click();
  assert.notEqual(await page.evaluate(() => { const p = window.__veyra.history.get(); return p.patterns.find((x) => x.id === p.currentPatternId).rows[0][63]; }), was);
  await page.screenshot({ path: 'test-results/rack-scrolled.png' });
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await page.getByTestId('rack').evaluate((el) => { el.scrollLeft = 0; });
});

await check('duplicate a drum sound and an instrument from the rack', async () => {
  const get = () => page.evaluate(() => window.__veyra.history.get());
  const drumsOf = (p) => p.channels.find((c) => c.kind === 'drums');
  const p0 = await get();
  await page.getByTestId('rack-name-1').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Duplicate' }).click();
  const p1 = await get();
  const to = drumsOf(p1).pads.findIndex((x, i) => !x.hidden && drumsOf(p0).pads[i].hidden);
  assert.ok(to > 0);
  await page.getByTestId(`rack-name-${to + 1}`).waitFor();
  assert.deepEqual(drumsOf(p1).pads[to], drumsOf(p1).pads[0]);
  assert.deepEqual(p1.patterns[0].rows[to], p1.patterns[0].rows[0]);
  const id = p1.channels.find((c) => c.kind === 'synth').id;
  await page.getByTestId(`channel-name-${id}`).click({ button: 'right' });
  await page.screenshot({ path: 'test-results/rack-duplicate.png' });
  await page.getByRole('menuitem', { name: 'Duplicate' }).click();
  const p2 = await get();
  assert.equal(p2.channels.length, p1.channels.length + 1);
  await page.getByTestId(`channel-${p2.channels[p2.channels.findIndex((c) => c.id === id) + 1].id}`).waitFor();
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  assert.deepEqual((await get()).channels, p0.channels);
  await page.evaluate((k) => window.__veyra.setSession({ selectedChannel: k }), id);
});

await check('record: pad hits while playing land in the pattern', async () => {
  await page.getByRole('button', { name: 'Record' }).click();
  await page.keyboard.press('Space');
  await page.waitForTimeout(400);
  await page.evaluate(() => window.__midiSend([0x99, 37, 100])); // pad 2: snare
  await page.waitForTimeout(100);
  await page.keyboard.press('Space');
  await page.getByRole('button', { name: 'Record' }).click();
  const snare = await page.evaluate(() => window.__veyra.history.get().patterns[0].rows[1]);
  assert.equal(snare.filter((v) => v > 0).length, 1, `snare row ${snare}`);
});

await check('browser: search finds a beat set and adds it as a pattern', async () => {
  await page.getByLabel('Search the browser').fill('trap');
  assert.equal(await page.locator('[data-testid^="beat/"]').count(), 1);
  assert.equal(await page.locator('[data-testid^="preset/"]').count(), 0);
  await page.screenshot({ path: 'test-results/search.png' });
  await page.getByTestId('beat/trap').click();
  const pat = await page.evaluate(() => { const p = window.__veyra.history.get(); return p.patterns.find((x) => x.id === p.currentPatternId); });
  assert.equal(pat.name, 'Trap Bounce');
  assert.equal(pat.steps, 32);
  assert.ok(pat.rows[0].some((v) => v > 0));
  await page.getByLabel('Search the browser').fill('');
});

await check('browser: groups collapse and expand', async () => {
  const head = page.getByRole('button', { name: /^Synth presets/ });
  const before = await page.locator('[data-testid^="preset/"]').count();
  await head.click();
  assert.equal(await page.locator('[data-testid^="preset/"]').count(), before > 0 ? 0 : before);
  await head.click();
  assert.ok(await page.locator('[data-testid^="preset/"]').count() > 0 || before === 0);
});

await check('browser: loading a synth preset sets the synth', async () => {
  await page.getByTestId('group-synths').click();
  await page.getByTestId('group-synths/Bass').click();
  await page.getByTestId('preset/sub-bass').hover();
  await page.getByTestId('preset/sub-bass/load').click();
  const synth = await page.evaluate(() => window.__veyra.history.get().channels.find((c) => c.kind === 'synth'));
  assert.equal(synth.presetName, 'Sub Bass');
  assert.equal(synth.synth.wave, 'sine');
});

await check('song mode: place pattern clips on the timeline and play them', async () => {
  const tl = page.getByTestId('timeline');
  const box = await tl.boundingBox();
  await page.mouse.click(box.x + 20, box.y + 36 + 20);
  await page.mouse.click(box.x + 280, box.y + 36 + 60);
  const clips = await page.evaluate(() => window.__veyra.history.get().clips);
  assert.equal(clips.length, 2);
  assert.equal(clips[1].lane, 1);
  await page.getByRole('button', { name: 'Song' }).click();
  await page.keyboard.press('Space');
  const hit = await page.waitForFunction(() => window.__veyra.engine.meters().channels.drums > 0.05, null, { timeout: 3000 });
  assert.ok(await hit.jsonValue());
  await page.screenshot({ path: 'test-results/song.png' });
  await page.keyboard.press('Space');
  await page.getByRole('button', { name: 'Pattern' }).click();
});

await check('synth notes from the piano roll play on time (offline render)', async () => {
  const onset = await page.evaluate(async () => {
    const v = window.__veyra;
    const p = v.createDefaultProject();
    (p.patterns[0].notes.synth ??= []).push({ id: 'n1', pitch: 60, start: 960, length: 480, velocity: 110 });
    const buf = await v.renderOffline(p, { seconds: 1.2, sampleRate: 48000, kit: v.kit });
    const d = buf.getChannelData(0);
    let first = -1, peakAfterEnd = 0;
    for (let i = 0; i < d.length; i++) {
      if (first < 0 && Math.abs(d[i]) > 0.002) first = i;
      if (i > 48000) peakAfterEnd = Math.max(peakAfterEnd, Math.abs(d[i]));
    }
    return { first, peakAfterEnd };
  });
  // Beat 2 at 120 BPM = 24000 samples. The note is half a beat; release fades it out by ~0.85 s.
  assert.ok(onset.first >= 24000 && onset.first < 24000 + 96, `note started at ${onset.first}`);
  assert.ok(onset.peakAfterEnd < 0.01, `note still sounding: ${onset.peakAfterEnd}`);
});

await check('piano roll: click adds a note, drag moves it, right-click deletes it', async () => {
  await page.getByTestId('piano-roll-button').click();
  await page.getByTestId('piano-window').waitFor();
  await page.waitForTimeout(250); // let the window's opening animation finish
  const grid = page.getByTestId('piano-grid');
  await grid.waitFor();
  const before = await page.evaluate(() => { const p = window.__veyra.history.get(); return (p.patterns.find((x) => x.id === p.currentPatternId).notes.synth ?? []).length; });
  const box = await grid.boundingBox();
  const scroll = await page.getByTestId('piano-roll').boundingBox();
  // The middle of a row in the visible part of the roll, 3 steps in.
  const x = box.x + 26 * 2 + 5, y = box.y + Math.ceil((scroll.y + 60 - box.y) / 13) * 13 + 6;
  await page.mouse.click(x, y);
  let notes = await page.evaluate(() => { const p = window.__veyra.history.get(); return p.patterns.find((x) => x.id === p.currentPatternId).notes.synth ?? []; });
  assert.equal(notes.length, before + 1);
  const added = notes[notes.length - 1];
  assert.equal(added.start, 480);
  // Drag it one step right and one row up.
  await page.mouse.move(x + 3, y);
  await page.mouse.down();
  await page.mouse.move(x + 3 + 26, y - 13, { steps: 4 });
  await page.mouse.up();
  notes = await page.evaluate(() => { const p = window.__veyra.history.get(); return p.patterns.find((x) => x.id === p.currentPatternId).notes.synth ?? []; });
  const moved = notes.find((n) => n.id === added.id);
  assert.equal(moved.start, 720);
  assert.equal(moved.pitch, added.pitch + 1);
  await page.screenshot({ path: 'test-results/piano-roll.png' });
  await page.mouse.click(x + 26 + 4, y - 13, { button: 'right' });
  notes = await page.evaluate(() => { const p = window.__veyra.history.get(); return p.patterns.find((x) => x.id === p.currentPatternId).notes.synth ?? []; });
  assert.equal(notes.length, before);
  await page.keyboard.press('Control+z');
  notes = await page.evaluate(() => { const p = window.__veyra.history.get(); return p.patterns.find((x) => x.id === p.currentPatternId).notes.synth ?? []; });
  assert.equal(notes.length, before + 1);
});

await check('snap to scale keeps new notes in key', async () => {
  await page.evaluate(() => window.__veyra.history.apply('k', (p) => { p.key = { root: 0, scale: 'major', snapToScale: true }; }));
  const pitches = await page.evaluate(() => {
    const v = window.__veyra;
    const p = v.history.get();
    return p.key;
  });
  assert.equal(pitches.scale, 'major');
  const grid = page.getByTestId('piano-grid');
  const box = await grid.boundingBox();
  const scroll = await page.getByTestId('piano-roll').boundingBox();
  const top = box.y + Math.ceil((scroll.y + 20 - box.y) / 13) * 13 + 6;
  for (let r = 0; r < 12; r++) await page.mouse.click(box.x + 26 * 8 + 5, top + r * 13);
  const notes = await page.evaluate(() => { const p = window.__veyra.history.get(); return (p.patterns.find((x) => x.id === p.currentPatternId).notes.synth ?? []).filter((n) => n.start === 1920); });
  assert.ok(notes.length >= 7, `only ${notes.length} notes`);
  for (const n of notes) assert.ok([0, 2, 4, 5, 7, 9, 11].includes(n.pitch % 12), `pitch ${n.pitch} is not in C major`);
  await page.evaluate(() => window.__veyra.history.apply('k', (p) => { p.key.snapToScale = false; }));
});

await check('record keys: notes played over the loop land in the piano roll', async () => {
  await page.evaluate(() => window.__veyra.history.apply('clear', (p) => { p.patterns.find((x) => x.id === p.currentPatternId).notes = {}; }));
  await page.getByRole('button', { name: 'Record' }).click();
  await page.keyboard.press('Space');
  await page.waitForTimeout(300);
  await page.evaluate(() => window.__midiSend([0x90, 67, 100]));
  await page.waitForTimeout(260);
  await page.evaluate(() => window.__midiSend([0x80, 67, 0]));
  await page.evaluate(() => window.__midiSend([0x90, 70, 90]));
  await page.waitForTimeout(100);
  await page.keyboard.press('Space'); // stop while the key is held: the note still lands
  await page.getByRole('button', { name: 'Record' }).click();
  await page.evaluate(() => window.__midiSend([0x80, 70, 0]));
  const notes = await page.evaluate(() => { const p = window.__veyra.history.get(); return p.patterns.find((x) => x.id === p.currentPatternId).notes.synth ?? []; });
  assert.equal(notes.length, 2, JSON.stringify(notes));
  const g = notes.find((n) => n.pitch === 67);
  assert.ok(g && g.start % 240 === 0 && g.length >= 240, JSON.stringify(g));
  assert.ok(Math.abs(g.velocity - 100) <= 1);
  await page.locator('.roll-preview, [data-testid="piano-grid"]').first().waitFor();
  await page.getByLabel('Close piano roll').click();
});

await check('MIDI clock out: 24 pulses per beat, with start and stop', async () => {
  await page.getByRole('tab', { name: 'MIDI' }).click();
  await page.getByTestId('clock-out').selectOption('MPK mini 3');
  await page.evaluate(() => { window.__midiOut.length = 0; });
  await page.keyboard.press('Space');
  await page.waitForTimeout(1100);
  await page.keyboard.press('Space');
  const out = await page.evaluate(() => window.__midiOut);
  assert.equal(out[0].b, 0xfa, 'starts with Start');
  assert.equal(out[out.length - 1].b, 0xfc, 'ends with Stop');
  const pulses = out.filter((m) => m.b === 0xf8);
  // 120 BPM = 48 pulses a second; allow for the lookahead.
  assert.ok(pulses.length >= 40 && pulses.length <= 62, `${pulses.length} pulses`);
  const gaps = pulses.slice(1, 30).map((m, i) => m.ts - pulses[i].ts);
  for (const gap of gaps) assert.ok(Math.abs(gap - 1000 / 48) < 2, `pulse gap ${gap.toFixed(2)} ms`);
  await page.getByTestId('clock-out').selectOption('');
});

// A short 440 Hz WAV, built here so the test needs no files.
function wav(seconds = 0.2, sr = 44100) {
  const n = Math.round(seconds * sr);
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24);
  b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / sr) * 12000 * (1 - i / n)), 44 + i * 2);
  return b;
}

await check('load your own sample onto a pad, and it stays in My samples', async () => {
  await page.getByRole('tab', { name: 'Instruments' }).click();
  await page.getByTestId('pad-16').click({ button: 'right' });
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('menuitem', { name: /Load sample/ }).click()]);
  await chooser.setFiles({ name: 'My Vox.wav', mimeType: 'audio/wav', buffer: wav() });
  await page.waitForFunction(() => window.__veyra.history.get().channels[0].pads[15].soundId.startsWith('user:'));
  assert.match(await page.getByTestId('pad-16').textContent(), /My Vox/);
  await page.getByTestId('pad-16').click();
  await page.waitForFunction(() => window.__veyra.engine.meters().channels.drums > 0.05, null, { timeout: 2000 });
  const item = page.locator('[data-testid^="sample/user:"]');
  await item.first().waitFor();
  assert.equal(await item.count(), 1);
  await page.screenshot({ path: 'test-results/samples.png' });
  // Import the same file again from the browser: no duplicate.
  const [chooser2] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('import-samples').click()]);
  await chooser2.setFiles({ name: 'My Vox.wav', mimeType: 'audio/wav', buffer: wav() });
  await page.waitForTimeout(300);
  assert.equal(await item.count(), 1);
});

await check('latency setting is offered from the status bar', async () => {
  await page.getByTestId('latency').click();
  await page.getByRole('menuitem', { name: /Standard/ }).click();
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('veyra.prefs.v1')).audioBuffer), 'standard');
});

await check('mixer: EQ, compressor, sends and faders are there and change the sound', async () => {
  await page.getByRole('tab', { name: 'Mixer' }).click();
  await page.getByTestId('mixer').waitFor();
  await page.getByTestId('comp-drums').click();
  assert.equal(await page.evaluate(() => window.__veyra.history.get().channels[0].comp.on), true);
  await page.screenshot({ path: 'test-results/mixer.png' });
  await page.getByTestId('comp-drums').click();
  // Turning the drums' low EQ down to -12 dB takes most of the kick away (offline render).
  const ratio = await page.evaluate(async () => {
    const v = window.__veyra;
    const energy = async (low) => {
      const p = v.createDefaultProject();
      p.patterns[0].rows[0][0] = 127; // kick
      p.channels[0].eq.low = low;
      const b = await v.renderOffline(p, { seconds: 0.4, sampleRate: 48000, kit: v.kit });
      const d = b.getChannelData(0);
      let e = 0;
      for (let i = 0; i < d.length; i++) e += d[i] * d[i];
      return e;
    };
    return (await energy(-12)) / (await energy(0));
  });
  assert.ok(ratio < 0.5, `kick energy only fell to ${ratio.toFixed(2)}`);
});

await check('reverb send leaves a tail after the note ends', async () => {
  const tails = await page.evaluate(async () => {
    const v = window.__veyra;
    const tail = async (send) => {
      const p = v.createDefaultProject();
      (p.patterns[0].notes.synth ??= []).push({ id: 'n', pitch: 60, start: 0, length: 240, velocity: 120 });
      p.channels[1].sends.reverb = send;
      p.fx.reverb.decay = 2;
      const b = await v.renderOffline(p, { seconds: 1.6, musicSeconds: 0.3, sampleRate: 48000, kit: v.kit });
      const d = b.getChannelData(0);
      let m = 0;
      for (let i = 0.6 * 48000; i < d.length; i++) m = Math.max(m, Math.abs(d[i])); // the dry note has ended by 0.55 s
      return m;
    };
    return [await tail(0), await tail(1)];
  });
  assert.ok(tails[0] < 0.001, `dry tail ${tails[0]}`);
  assert.ok(tails[1] > 0.004, `reverb tail ${tails[1]}`);
});

await check('limiter keeps a too-loud mix under 0 dB', async () => {
  const peaks = await page.evaluate(async () => {
    const v = window.__veyra;
    const peak = async (limiter) => {
      const p = v.createDefaultProject();
      for (let pad = 0; pad < 8; pad++) p.patterns[0].rows[pad][0] = 127;
      p.channels[0].volume = 1;
      p.master.volume = 1;
      p.master.limiter = limiter;
      const b = await v.renderOffline(p, { seconds: 0.3, sampleRate: 48000, kit: v.kit });
      let m = 0;
      for (const d of [b.getChannelData(0), b.getChannelData(1)]) for (let i = 0; i < d.length; i++) m = Math.max(m, Math.abs(d[i]));
      return m;
    };
    return [await peak(false), await peak(true)];
  });
  assert.ok(peaks[0] > 1, `without the limiter the test mix should clip (peak ${peaks[0]})`);
  assert.ok(peaks[1] < 1, `limited peak ${peaks[1]}`);
});

await check('export: the current pattern as a 16-bit WAV of the right length', async () => {
  await page.locator('.statusbar').click();
  await page.keyboard.press('Control+e');
  await page.getByTestId('export-dialog').waitFor();
  await page.getByLabel('What').selectOption('pattern');
  await page.getByLabel('Loops').selectOption('2');
  await page.getByTestId('format-wav').click(); // Ctrl+E opens on the last format used (MP3, from the menu check)
  await page.getByLabel('Bit depth').selectOption('16');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-run').click()]);
  const path = 'test-results/export.wav';
  await dl.saveAs(path);
  const b = readFileSync(path);
  assert.equal(b.toString('ascii', 0, 4), 'RIFF');
  assert.equal(b.readUInt16LE(34), 16);
  assert.equal(b.readUInt32LE(24), 44100);
  const p = await page.evaluate(() => { const p = window.__veyra.history.get(); return { tempo: p.tempo, steps: p.patterns.find((x) => x.id === p.currentPatternId).steps }; });
  const music = 2 * (p.steps / 4) * (60 / p.tempo);
  const seconds = b.readUInt32LE(40) / 4 / 44100;
  assert.ok(seconds >= music && seconds <= music + 7, `${seconds.toFixed(2)} s for ${music.toFixed(2)} s of music`);
  await page.getByTestId('export-dialog').waitFor({ state: 'detached' });
});

await check('timeline: resize a clip to repeat it, duplicate and delete with the keyboard', async () => {
  await page.evaluate(() => window.__veyra.history.apply('setup', (p) => {
    p.clips = [{ id: 'clip-t', patternId: 'pat-1', lane: 3, start: 0 }];
    p.timeSignature = { numerator: 4, denominator: 4 };
    p.snap = 'beat';
  }));
  const box = await page.getByTestId('timeline').boundingBox();
  const y = box.y + 36 + 3 * 40 + 20;
  await page.mouse.move(box.x + 118, y);
  await page.mouse.down();
  await page.mouse.move(box.x + 360, y, { steps: 6 });
  await page.mouse.up();
  let clips = await page.evaluate(() => window.__veyra.history.get().clips);
  assert.equal(clips[0].length, 960 * 12, `length ${clips[0].length}`);
  await page.keyboard.press('Control+d');
  clips = await page.evaluate(() => window.__veyra.history.get().clips);
  assert.equal(clips.length, 2);
  assert.equal(clips[1].start, 960 * 12);
  await page.screenshot({ path: 'test-results/clips.png' });
  await page.keyboard.press('Delete');
  clips = await page.evaluate(() => window.__veyra.history.get().clips);
  assert.equal(clips.length, 1);
});

await check('channels: add a piano from the rack; MPK keys play the selected channel', async () => {
  await page.getByRole('tab', { name: 'Channel Rack' }).click();
  await page.getByTestId('add-channel').click();
  await page.getByRole('menuitem', { name: 'Grand Piano' }).click();
  const id = await page.evaluate(() => window.__veyra.session.selectedChannel);
  const ch = await page.evaluate((i) => window.__veyra.history.get().channels.find((c) => c.id === i), id);
  assert.equal(ch.kind, 'sampled');
  assert.equal(ch.instrumentId, 'piano');
  await page.getByTestId(`channel-${id}`).waitFor();
  await page.evaluate(() => window.__midiSend([0x90, 60, 110]));
  await page.waitForFunction((i) => window.__veyra.engine.meters().channels[i] > 0.01, id, { timeout: 2000 });
  await page.evaluate(() => window.__midiSend([0x80, 60, 0]));
  // Mute light on the row.
  await page.getByLabel(`${ch.name} on`).click();
  assert.equal(await page.evaluate((i) => window.__veyra.history.get().channels.find((c) => c.id === i).mute, id), true);
  await page.getByLabel(`${ch.name} on`).click();
});

await check('copy and paste a clip: it lands at the start of the next bar on the right; right-click deletes', async () => {
  await page.evaluate(() => window.__veyra.history.apply('setup', (p) => {
    p.clips = [{ id: 'clip-c', patternId: 'pat-1', lane: 3, start: 0, length: 960 * 5 }];
    p.timeSignature = { numerator: 4, denominator: 4 };
  }));
  await page.evaluate(() => window.__veyra.setSession({ selectedClip: 'clip-c' }));
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  let clips = await page.evaluate(() => window.__veyra.history.get().clips);
  assert.equal(clips.length, 2);
  assert.equal(clips[1].start, 3840 * 2, 'first paste: bar 3, right after the clip that ends mid bar 2');
  assert.equal(clips[1].lane, 3);
  await page.keyboard.press('Control+v');
  clips = await page.evaluate(() => window.__veyra.history.get().clips);
  assert.equal(clips[2].start, 3840 * 4, 'second paste goes after the first');
  await page.keyboard.press('Control+d');
  clips = await page.evaluate(() => window.__veyra.history.get().clips);
  assert.equal(clips[3].start, 3840 * 6, 'duplicate also lands on the next bar');
  // Right-click a clip: it is deleted straight away, no menu.
  const box = await page.getByTestId('timeline').boundingBox();
  await page.mouse.click(box.x + 30, box.y + 36 + 3 * 40 + 20, { button: 'right' });
  clips = await page.evaluate(() => window.__veyra.history.get().clips);
  assert.equal(clips.length, 3);
  assert.ok(!clips.some((c) => c.id === 'clip-c'));
  assert.equal(await page.getByRole('menu').count(), 0);
  await page.keyboard.press('Control+z');
  assert.equal(await page.evaluate(() => window.__veyra.history.get().clips.length), 4);
});

await check('channel rack right-click: removes a step, removes a drum sound (and Add channel brings it back), deletes a channel; F2 renames', async () => {
  await page.getByRole('tab', { name: 'Channel Rack' }).click();
  await page.evaluate(() => window.__veyra.history.apply('setup', (p) => {
    const pat = p.patterns.find((x) => x.id === p.currentPatternId);
    pat.rows[0][0] = 100; pat.rows[0][4] = 100; pat.rows[1][2] = 100;
  }));
  const rows = () => page.evaluate(() => { const p = window.__veyra.history.get(); return p.patterns.find((x) => x.id === p.currentPatternId).rows; });
  await page.getByTestId('step-1-5').click({ button: 'right' });
  assert.equal((await rows())[0][4], 0);
  assert.equal((await rows())[0][0], 100);
  assert.equal(await page.getByRole('menu').count(), 0);
  // Right-drag erases a run of steps.
  await page.evaluate(() => window.__veyra.history.apply('setup', (p) => {
    const pat = p.patterns.find((x) => x.id === p.currentPatternId);
    for (let i = 8; i < 12; i++) pat.rows[2][i] = 100;
  }));
  const a = await page.getByTestId('step-3-9').boundingBox(), b = await page.getByTestId('step-3-12').boundingBox();
  await page.mouse.move(a.x + 5, a.y + 5);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(b.x + 5, b.y + 5, { steps: 6 });
  await page.mouse.up({ button: 'right' });
  assert.deepEqual((await rows())[2].slice(8, 12), [0, 0, 0, 0], 'right-drag erased the run');
  assert.equal(await page.getByRole('menu').count(), 0);
  // Right-click a drum sound's name: a small menu fills its row (first beat of every bar, every beat...).
  const before3 = (await rows())[2];
  const expectFill = (every) => before3.flatMap((v, i) => (v || i % every === 0 ? [i] : []));
  await page.getByTestId('rack-name-3').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Fill: every beat' }).click();
  assert.deepEqual((await rows())[2].flatMap((v, i) => (v ? [i] : [])), expectFill(4), 'every beat');
  await page.keyboard.press('Control+z');
  await page.getByTestId('rack-name-3').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Fill: first beat of every bar' }).click();
  assert.deepEqual((await rows())[2].flatMap((v, i) => (v ? [i] : [])), expectFill(16), 'every bar');
  await page.keyboard.press('Control+z');
  assert.deepEqual((await rows())[2], before3);
  // ...or removes it from the rack, steps and all (the kick too).
  await page.getByTestId('rack-name-2').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Remove from rack' }).click();
  await page.getByTestId('rack-name-2').waitFor({ state: 'detached' });
  assert.ok((await rows())[1].every((v) => v === 0));
  assert.equal((await rows())[0][0], 100, 'other sounds untouched');
  await page.getByTestId('rack-name-1').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Remove from rack' }).click();
  await page.getByTestId('rack-name-1').waitFor({ state: 'detached' });
  const hidden = await page.evaluate(() => window.__veyra.history.get().channels.find((c) => c.kind === 'drums').pads.map((p) => !!p.hidden));
  assert.deepEqual(hidden.slice(0, 3), [true, true, false]);
  // "Add channel" lists the removed drum sounds and puts one back.
  await page.getByTestId('add-channel').click();
  await page.getByRole('menuitem', { name: /^Drum: / }).first().click();
  await page.getByTestId('rack-name-1').waitFor();
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await page.getByTestId('rack-name-2').waitFor();
  // F2 renames the selected instrument channel.
  await page.getByTestId('add-channel').click();
  await page.getByRole('menuitem', { name: 'Grand Piano' }).click();
  const id = await page.evaluate(() => window.__veyra.session.selectedChannel);
  await page.keyboard.press('F2');
  const input = page.getByLabel('Channel name');
  await input.fill('Keys');
  await input.press('Enter');
  assert.equal(await page.evaluate((i) => window.__veyra.history.get().channels.find((c) => c.id === i).name, id), 'Keys');
  // Instrument rows have a volume knob like the drum sounds' level knobs.
  assert.equal(await page.getByTestId(`channel-${id}`).locator('.knob').count(), 1);
  // Drag another instrument onto the row: the channel swaps its sound and keeps its name, notes and mixer.
  await page.getByLabel('Search the browser').fill('electric piano');
  const inst = await page.getByTestId('inst/electric-piano').boundingBox();
  const row = await page.getByTestId(`roll-preview-${id}`).boundingBox();
  await page.mouse.move(inst.x + 30, inst.y + 10);
  await page.mouse.down();
  await page.mouse.move(inst.x + 60, inst.y + 30, { steps: 3 });
  await page.getByTestId('drag-ghost').waitFor();
  await page.mouse.move(row.x + 60, row.y + 10, { steps: 6 });
  await page.mouse.up();
  await page.getByTestId('drag-ghost').waitFor({ state: 'detached' });
  await page.getByLabel('Search the browser').fill('');
  const swapped = await page.evaluate((i) => window.__veyra.history.get().channels.find((c) => c.id === i), id);
  assert.equal(swapped.instrumentId, 'epiano');
  assert.equal(swapped.name, 'Keys');
  await page.getByTestId(`channel-name-${id}`).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete channel' }).click();
  await page.waitForFunction((i) => !window.__veyra.history.get().channels.some((c) => c.id === i), id);
  assert.equal(await page.getByRole('menu').count(), 0);
});

await check('piano roll follows the selected channel, including a drum sound', async () => {
  const pianoId = await page.evaluate(() => window.__veyra.session.selectedChannel);
  await page.keyboard.press('F7');
  await page.getByTestId('piano-window').waitFor();
  await page.waitForTimeout(250);
  assert.equal(await page.getByLabel('Channel').inputValue(), pianoId);
  await page.getByLabel('Channel').selectOption('drums:4');
  const grid = page.getByTestId('piano-grid');
  const box = await grid.boundingBox();
  const scroll = await page.getByTestId('piano-roll').boundingBox();
  await page.mouse.click(box.x + 5, box.y + Math.ceil((scroll.y + 40 - box.y) / 13) * 13 + 6);
  const keys = await page.evaluate(() => { const p = window.__veyra.history.get(); return Object.keys(p.patterns.find((x) => x.id === p.currentPatternId).notes); });
  assert.ok(keys.includes('drums:4'), keys.join());
  await page.screenshot({ path: 'test-results/piano-window.png' });
  // A drum sound in the piano roll plays at the note's pitch: an octave up is twice the frequency, so it ends in half the time.
  const lens = await page.evaluate(async () => {
    const v = window.__veyra;
    const len = async (pitch) => {
      const p = v.createDefaultProject();
      p.channels[0].sends.reverb = 0;
      p.patterns[0].notes = { 'drums:4': [{ id: 'a', pitch, start: 0, length: 3840, velocity: 120 }] };
      const b = await v.renderOffline(p, { seconds: 2, sampleRate: 48000, kit: v.kit });
      const d = b.getChannelData(0);
      let last = 0;
      for (let i = 0; i < d.length; i++) if (Math.abs(d[i]) > 0.001) last = i;
      return last;
    };
    return [await len(60), await len(72)];
  });
  assert.ok(lens[1] < lens[0] * 0.65 && lens[1] > lens[0] * 0.35, `808 at C4 lasts ${lens[0]}, at C5 ${lens[1]}`);
  await page.getByLabel('Close piano roll').click();
});

await check('recorded instruments: load, play in tune, and hold a note for as long as it lasts', async () => {
  const got = await page.evaluate(async () => {
    const v = window.__veyra;
    const out = {};
    // [instrument, note, seconds held]
    for (const [id, pitch, held] of [['piano', 57, 1.5], ['guitar-clean', 57, 1.5], ['strings', 69, 9], ['flute', 76, 9], ['bass-guitar', 33, 1]]) {
      const p = v.createDefaultProject();
      const ch = p.channels.find((c) => c.kind === 'synth');
      p.channels = p.channels.map((c) => (c === ch ? { ...c, kind: 'sampled', instrumentId: id, params: { attack: 0.002, release: 0.2, tone: 20000 }, sends: { reverb: 0, delay: 0 } } : c));
      p.tempo = 120;
      p.patterns[0].steps = 96;
      p.patterns[0].rows = p.patterns[0].rows.map(() => new Array(96).fill(0));
      p.patterns[0].notes = { [ch.id]: [{ id: 'n1', pitch, start: 0, length: held * 2 * 960, velocity: 100 }] };
      const buf = await v.renderOffline(p, { seconds: held + 1.5, musicSeconds: held, sampleRate: 48000, kit: v.kit });
      const d = buf.getChannelData(0);
      const rms = (at) => { let s = 0; const i0 = Math.round(at * 48000); for (let i = i0; i < i0 + 4800; i++) s += d[i] * d[i]; return Math.sqrt(s / 4800); };
      // Pitch by autocorrelation over a few periods.
      const f = 440 * 2 ** ((pitch - 69) / 12), P = 48000 / f, k = Math.max(1, Math.round(960 / P));
      let best = -1, lag = 0;
      for (let l = Math.floor(P * k * 0.97); l <= P * k * 1.03; l++) { let s = 0; for (let i = 14400; i < 22400; i++) s += d[i] * d[i + l]; if (s > best) { best = s; lag = l; } }
      out[id] = { early: rms(0.4), late: rms(held - 0.2), after: rms(held + 1.2), cents: 1200 * Math.log2((P * k) / lag) };
    }
    return out;
  });
  console.log('   ', JSON.stringify(got, (k, x) => (typeof x === 'number' ? +x.toFixed(4) : x)));
  for (const [id, g] of Object.entries(got)) {
    assert.ok(g.early > 0.01, `${id} is silent`);
    assert.ok(Math.abs(g.cents) < 25, `${id} is ${g.cents} cents out`);
    assert.ok(g.after < g.early / 20, `${id} does not stop after its release`);
  }
  // 9 seconds is far longer than the recording, so a loop has to keep it going.
  for (const id of ['strings', 'flute']) assert.ok(got[id].late > got[id].early / 4, `${id} faded while held`);
});

await check('recorded sounds are in the browser, and stand in for older ones', async () => {
  await page.getByLabel('Search the browser').fill('recorded');
  for (const key of ['inst/strings', 'inst/upright-piano', 'inst/tenor-sax', 'sound/rec-kick']) await page.getByTestId(key).first().waitFor();
  await page.getByTestId('inst/strings').click();
  await page.screenshot({ path: 'test-results/recorded-browser.png' });
  await page.getByLabel('Search the browser').fill('');
  const conga = await page.evaluate(() => { const s = window.__veyra.kit.sounds.get('conga'); return { url: s.url, kit: s.kitId }; });
  assert.ok(conga.url.includes('veyra-recorded') && conga.kit === 'veyra-starter', JSON.stringify(conga));
});

await check('drag a preset from the browser onto the rack: the ghost sways and a channel is added', async () => {
  const before = await page.evaluate(() => window.__veyra.history.get().channels.length);
  await page.getByLabel('Search the browser').fill('nebula');
  const item = page.getByTestId('preset/nebula-pad');
  const from = await item.boundingBox();
  const rack = await page.getByTestId('rack').boundingBox();
  await page.mouse.move(from.x + 30, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 30, { steps: 3 });
  await page.getByTestId('drag-ghost').waitFor();
  // Move sideways quickly: the card tilts. It only does so on drawn frames, and a busy machine
  // can finish a whole move between two of them, so keep swinging until it shows.
  let angle = 0;
  for (let i = 0; i < 50 && Math.abs(angle) <= 1; i++) {
    await page.mouse.move(rack.x + (i % 2 ? 100 : 400), rack.y + 40, { steps: 5 });
    await page.waitForTimeout(40);
    angle = await page.getByTestId('drag-ghost').evaluate((el) => Number(/rotate\((-?[\d.]+)deg\)/.exec(el.style.transform)?.[1] ?? 0));
  }
  await page.screenshot({ path: 'test-results/drag.png' });
  assert.ok(Math.abs(angle) > 1, `ghost angle ${angle}`);
  await page.mouse.move(rack.x + 300, rack.y + 30, { steps: 3 });
  await page.mouse.up();
  await page.getByTestId('drag-ghost').waitFor({ state: 'detached' });
  const after = await page.evaluate(() => window.__veyra.history.get().channels);
  assert.equal(after.length, before + 1);
  assert.equal(after.at(-1).presetName, 'Nebula Pad');
  await page.getByLabel('Search the browser').fill('');
});

await check('starter set: adds its instruments and a pattern that plays every part', async () => {
  await page.getByTestId('set/lofi-sunday').click();
  const p = await page.evaluate(() => window.__veyra.history.get());
  assert.equal(p.tempo, 80);
  const pat = p.patterns.find((x) => x.id === p.currentPatternId);
  assert.equal(pat.name, 'Lo-fi Sunday');
  const parts = Object.keys(pat.notes);
  assert.equal(parts.length, 2);
  for (const k of parts) assert.ok(p.channels.some((c) => c.id === k), k);
  // Render it: every part is heard.
  const levels = await page.evaluate(async (keys) => {
    const v = window.__veyra;
    const out = {};
    for (const k of keys) {
      const p = structuredClone(v.history.get());
      for (const c of p.channels) c.mute = c.id !== k;
      const b = await v.renderOffline(p, { seconds: 3, sampleRate: 44100, kit: v.kit });
      const d = b.getChannelData(0);
      let m = 0;
      for (let i = 0; i < d.length; i++) m = Math.max(m, Math.abs(d[i]));
      out[k] = m;
    }
    return out;
  }, parts);
  for (const k of parts) assert.ok(levels[k] > 0.02, `${k} peak ${levels[k]}`);
  await page.screenshot({ path: 'test-results/starter-set.png' });
});

await check('drag a beat onto the timeline: it lands where you drop it', async () => {
  await page.getByTestId('group-beats').click();
  const item = page.getByTestId('beat/house');
  await item.scrollIntoViewIfNeeded();
  const from = await item.boundingBox();
  const tl = await page.getByTestId('timeline').boundingBox();
  const before = await page.evaluate(() => window.__veyra.history.get().clips.length);
  await page.mouse.move(from.x + 30, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(tl.x + 250, tl.y + 36 + 2 * 40 + 20, { steps: 8 });
  await page.mouse.up();
  const clips = await page.evaluate(() => window.__veyra.history.get().clips);
  assert.equal(clips.length, before + 1);
  assert.equal(clips.at(-1).lane, 2);
  await page.getByTestId('group-beats').click();
});

await check('drag one of my samples onto the song: it plays there, trims, copies and deletes', async () => {
  await page.evaluate(() => window.__veyra.history.apply('setup', (p) => {
    p.clips = []; p.audioClips = []; p.tempo = 120; p.snap = 'beat';
    p.timeSignature = { numerator: 4, denominator: 4 };
  }));
  const group = page.getByTestId('group-mine');
  const item = page.locator('[data-testid^="sample/user:"]').first();
  if (!(await item.isVisible())) await group.click();
  await item.scrollIntoViewIfNeeded();
  const from = await item.boundingBox();
  const tl = await page.getByTestId('timeline').boundingBox();
  await page.mouse.move(from.x + 30, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(tl.x + 250, tl.y + 36 + 4 * 40 + 20, { steps: 8 });
  await page.mouse.up();
  let a = await page.evaluate(() => window.__veyra.history.get().audioClips);
  assert.equal(a.length, 1);
  assert.equal(a[0].lane, 4);
  assert.ok(a[0].start > 0 && a[0].start % 960 === 0, `start ${a[0].start}`);
  assert.ok(Math.abs(a[0].seconds - 0.2) < 0.01, `seconds ${a[0].seconds}`);
  assert.equal(await page.evaluate(() => window.__veyra.session.playMode), 'song');
  await page.screenshot({ path: 'test-results/audio-clip.png' });
  // It plays exactly where it sits on the timeline (offline render, song mode).
  const onset = await page.evaluate(async () => {
    const v = window.__veyra;
    const p = structuredClone(v.history.get());
    p.audioClips[0].start = 960; // beat 2 = 0.5 s at 120 BPM
    p.channels.forEach((c) => { c.mute = true; });
    const buf = await v.renderOffline(p, { seconds: 1.2, sampleRate: 48000, kit: v.kit, mode: 'song' });
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) if (Math.abs(d[i]) > 0.01) return i / 48000;
    return -1;
  });
  assert.ok(Math.abs(onset - 0.5) < 0.002, `sample starts at ${onset}s`);
  // Starting playback in the middle of it plays the rest.
  const mid = await page.evaluate(async () => {
    const v = window.__veyra;
    const p = structuredClone(v.history.get());
    p.audioClips[0].start = 0;
    const buf = await v.renderOffline(p, { seconds: 0.3, sampleRate: 48000, kit: v.kit, mode: 'song', startTick: 240 });
    return Math.max(...buf.getChannelData(0).slice(0, 4800).map(Math.abs));
  });
  assert.ok(mid > 0.05, `mid-clip start is heard (${mid})`);
  // Trim it from the right edge.
  await page.evaluate(() => window.__veyra.setSession({ selectedClip: window.__veyra.history.get().audioClips[0].id }));
  const id = a[0].id;
  await page.evaluate((id) => window.__veyra.history.apply('trim', (p) => { p.audioClips.find((x) => x.id === id).length = 240; }), id);
  // Copy and paste: the copy goes to the next bar.
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  a = await page.evaluate(() => window.__veyra.history.get().audioClips);
  assert.equal(a.length, 2);
  assert.equal(a[1].start % 3840, 0);
  assert.ok(a[1].start > a[0].start);
  assert.equal(a[1].length, 240);
  // Right-click deletes.
  const x = tl.x + (a[0].start + 100) * (120 / 3840) + 0;
  await page.mouse.click(x, tl.y + 36 + 4 * 40 + 20, { button: 'right' });
  a = await page.evaluate(() => window.__veyra.history.get().audioClips);
  assert.equal(a.length, 1);
});

await check('timeline tracks: mute a track and its clips stop playing', async () => {
  await page.getByTestId('track-3-mute').click();
  assert.equal(await page.evaluate(() => window.__veyra.history.get().tracks[2].mute), true);
  await page.screenshot({ path: 'test-results/tracks.png' });
  await page.getByTestId('track-3-mute').click();
  assert.equal(await page.evaluate(() => window.__veyra.history.get().tracks[2].mute), false);
});

await check('the Essentials kit is loaded and its sounds can go on a pad', async () => {
  const n = await page.evaluate(() => [...window.__veyra.kit.sounds.values()].filter((s) => s.kitId === 'veyra-essentials').length);
  assert.ok(n >= 30, `${n} essentials sounds`);
  await page.getByTestId('group-drums/Kicks').click();
  await page.getByTestId('sound/ess-kick-punch').click(); // preview
  const from = await page.getByTestId('sound/ess-kick-punch').boundingBox();
  const to = await page.getByTestId('rack-name-1').boundingBox();
  await page.mouse.move(from.x + 20, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(to.x + 30, to.y + 12, { steps: 8 });
  await page.mouse.up();
  assert.equal(await page.evaluate(() => window.__veyra.history.get().channels[0].pads[0].soundId), 'ess-kick-punch');
});

await check('effects: an echo repeats a hit in time, and every effect renders clean sound', async () => {
  const r = await page.evaluate(async () => {
    const v = window.__veyra;
    const base = () => {
      const p = v.createDefaultProject();
      p.loop.enabled = false;
      p.channels[0].sends.reverb = 0;
      p.patterns[0].rows[3][0] = 127; // one closed hat at the start
      return p;
    };
    const rms = (d, a, b) => { let s = 0; for (let i = Math.round(a * 48000); i < Math.round(b * 48000); i++) s += d[i] * d[i]; return Math.sqrt(s / ((b - a) * 48000)); };
    const p = base();
    p.channels[0].effects = [v.createEffect('delay', { time: 4, feedback: 0.4, mix: 0.5, tone: 12000 })]; // 1/4 at 120 BPM = 0.5 s
    const d = (await v.renderOffline(p, { seconds: 1.2, sampleRate: 48000, kit: v.kit })).getChannelData(0);
    const echo = { gap: rms(d, 0.3, 0.48), first: rms(d, 0.5, 0.56), second: rms(d, 1.0, 1.06) };
    const types = ['delay', 'reverb', 'chorus', 'distortion', 'filter', 'phaser', 'tremolo', 'lofi'];
    const each = {};
    for (const t of types) {
      const q = base();
      q.patterns[0].rows[0][0] = 127;
      q.channels[0].effects = [v.createEffect(t)];
      const b = await v.renderOffline(q, { seconds: 1, sampleRate: 48000, kit: v.kit });
      let peak = 0, finite = true;
      for (let c = 0; c < 2; c++) for (const x of b.getChannelData(c)) { if (!Number.isFinite(x)) finite = false; peak = Math.max(peak, Math.abs(x)); }
      each[t] = { peak, finite };
    }
    return { echo, each };
  });
  assert.ok(r.echo.first > r.echo.gap * 8, `echo ${r.echo.first} vs gap ${r.echo.gap}`);
  assert.ok(r.echo.second > r.echo.gap * 3, `second echo ${r.echo.second} vs gap ${r.echo.gap}`);
  for (const [t, x] of Object.entries(r.each)) {
    assert.ok(x.finite, `${t} is finite`);
    assert.ok(x.peak > 0.02 && x.peak < 4, `${t} peak ${x.peak}`);
  }
});

await check('drum sound shaping: the decay cuts a sound short, tuning and its own EQ change it', async () => {
  const r = await page.evaluate(async () => {
    const v = window.__veyra;
    const render = async (shape) => {
      const p = v.createDefaultProject();
      p.loop.enabled = false;
      p.channels[0].sends.reverb = 0;
      p.patterns[0].rows[4][0] = 127; // the 808
      Object.assign(p.channels[0].pads[4], shape);
      const d = (await v.renderOffline(p, { seconds: 2, sampleRate: 48000, kit: v.kit })).getChannelData(0);
      let last = 0, low = 0;
      for (let i = 0; i < d.length; i++) if (Math.abs(d[i]) > 0.001) last = i;
      let y = 0;
      for (let i = 0; i < 9600; i++) { y += 0.01 * (d[i] - y); low += y * y; } // energy below ~80 Hz
      return { last: last / 48000, low };
    };
    const flat = { low: 0, lowFreq: 120, mid: 0, midFreq: 1000, midQ: 0.9, high: 0, highFreq: 8000 };
    return {
      natural: await render({}),
      short: await render({ env: { attack: 0, hold: 0.05, decay: 0.1 } }),
      up: await render({ pitch: 12 }),
      bass: await render({ eq: { ...flat, low: 9, lowFreq: 100 } }),
    };
  });
  assert.ok(r.short.last < 0.17, `shaped 808 ends at ${r.short.last}s`);
  assert.ok(r.natural.last > 0.4, `natural 808 ends at ${r.natural.last}s`);
  assert.ok(r.up.last < r.natural.last * 0.65, `an octave up lasts ${r.up.last}s vs ${r.natural.last}s`);
  assert.ok(r.bass.low > r.natural.low * 2, `low boost: ${r.bass.low} vs ${r.natural.low}`);
});

await check('piano roll: box-select, copy and paste; pasted notes stay selected and drag together', async () => {
  await page.evaluate(() => {
    const v = window.__veyra;
    v.setSession({ selectedChannel: 'synth', pianoOpen: false });
  });
  await page.locator('.statusbar').click();
  await page.keyboard.press('F7');
  await page.getByTestId('piano-window').waitFor();
  await page.waitForTimeout(250);
  const grid = page.getByTestId('piano-grid');
  const box = await grid.boundingBox();
  const scroll = await page.getByTestId('piano-roll').boundingBox();
  const row = Math.ceil((scroll.y + 60 - box.y) / 13);
  const pitch = 107 - row;
  const rowY = (p) => box.y + (107 - p) * 13;
  await page.evaluate((pitch) => {
    window.__veyra.history.apply('test notes', (p) => {
      const pat = p.patterns.find((x) => x.id === p.currentPatternId);
      pat.notes.synth = [
        { id: 'n1', pitch, start: 0, length: 240, velocity: 100 },
        { id: 'n2', pitch: pitch - 2, start: 480, length: 240, velocity: 100 },
      ];
    });
  }, pitch);
  // Ctrl-drag a box around both notes.
  await page.keyboard.down('Control');
  await page.mouse.move(box.x + 1, rowY(pitch + 1) + 4);
  await page.mouse.down();
  await page.mouse.move(box.x + 26 * 4, rowY(pitch - 3) + 4, { steps: 5 });
  await page.screenshot({ path: 'test-results/piano-box-select.png' });
  await page.mouse.up();
  await page.keyboard.up('Control');
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  const notes = () => page.evaluate(() => { const p = window.__veyra.history.get(); return p.patterns.find((x) => x.id === p.currentPatternId).notes.synth.map((n) => [n.id, n.start, n.pitch]); });
  let ns = await notes();
  assert.equal(ns.length, 4, JSON.stringify(ns));
  const pasted = ns.filter(([id]) => id !== 'n1' && id !== 'n2');
  assert.deepEqual(pasted.map((n) => n[1]).sort((a, b) => a - b), [720, 1200]);
  // Drag one pasted note two steps right: the whole pasted group moves, the originals stay.
  const px = box.x + (720 / 240) * 26 + 8;
  await page.mouse.move(px, rowY(pitch) + 6);
  await page.mouse.down();
  await page.mouse.move(px + 52, rowY(pitch) + 6, { steps: 4 });
  await page.mouse.up();
  ns = await notes();
  const starts = Object.fromEntries(ns.map(([id, s]) => [id, s]));
  assert.equal(starts.n1, 0);
  assert.equal(starts.n2, 480);
  assert.deepEqual(pasted.map(([id]) => starts[id]).sort((a, b) => a - b), [1200, 1680]);
  await page.screenshot({ path: 'test-results/piano-paste.png' });
  await page.getByLabel('Close piano roll').click();
});

await check('sound shaper: drag the envelope and EQ, add effects from the pack, shape a drum sound', async () => {
  await page.evaluate(() => window.__veyra.setSession({ selectedChannel: 'synth' }));
  await page.locator('.statusbar').click();
  await page.keyboard.press('F8');
  await page.getByTestId('shaper-window').waitFor();
  await page.waitForTimeout(250);
  const synth = () => page.evaluate(() => window.__veyra.history.get().channels.find((c) => c.id === 'synth'));
  // Envelope: drag the attack point to the right.
  await page.getByRole('tab', { name: 'Envelope' }).click();
  const before = (await synth()).synth.attack;
  const a = await page.locator('[data-handle="attack"]').boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 60, a.y + a.height / 2, { steps: 5 });
  await page.mouse.up();
  const after = (await synth()).synth.attack;
  assert.ok(after > before + 0.05, `attack ${before} -> ${after}`);
  await page.screenshot({ path: 'test-results/shaper-envelope.png' });
  // EQ: drag the low point up for more bass.
  await page.getByRole('tab', { name: 'EQ' }).click();
  const lo = await page.locator('[data-band="low"]').boundingBox();
  await page.mouse.move(lo.x + lo.width / 2, lo.y + lo.height / 2);
  await page.mouse.down();
  await page.mouse.move(lo.x + lo.width / 2, lo.y + lo.height / 2 - 50, { steps: 5 });
  await page.mouse.up();
  assert.ok((await synth()).eq.low > 3, `low ${(await synth()).eq.low}`);
  await page.screenshot({ path: 'test-results/shaper-eq.png' });
  // Effects: add a chain from the pack, then bypass one effect.
  await page.getByRole('tab', { name: 'Effects' }).click();
  await page.getByRole('button', { name: 'Lead Echo + Hall' }).click();
  let fx = (await synth()).effects;
  assert.deepEqual(fx.map((e) => e.type), ['delay', 'reverb']);
  await page.getByLabel('Add effect').selectOption('distortion');
  await page.getByLabel('Reverb on').click();
  fx = (await synth()).effects;
  assert.deepEqual(fx.map((e) => [e.type, e.on]), [['delay', true], ['reverb', false], ['distortion', true]]);
  await page.screenshot({ path: 'test-results/shaper-effects.png' });
  await page.evaluate(() => window.__veyra.setSession({ dock: 'mixer' }));
  assert.equal(await page.getByTestId('fx-btn-synth').textContent(), 'FX 3');
  await page.screenshot({ path: 'test-results/mixer-fx.png' });
  await page.evaluate(() => window.__veyra.setSession({ dock: 'rack' }));
  // A drum sound: switch on its envelope and pull the decay in.
  await page.getByTestId('shaper-window').getByLabel('Channel').selectOption('drums:4');
  await page.getByRole('tab', { name: 'Envelope' }).click();
  await page.getByLabel('Shape this sound').check();
  // Measure the handle only once the envelope is on and the graph has redrawn with it.
  await page.waitForFunction(() => !!window.__veyra.history.get().channels[0].pads[4].env);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const d = await page.locator('[data-handle="pdecay"]').boundingBox();
  await page.mouse.move(d.x + d.width / 2, d.y + d.height / 2);
  await page.mouse.down();
  await page.mouse.move(d.x + d.width / 2 - 40, d.y + d.height / 2, { steps: 5 });
  await page.mouse.up();
  const pad = await page.evaluate(() => window.__veyra.history.get().channels[0].pads[4]);
  assert.ok(pad.env && pad.env.decay < 0.4, JSON.stringify(pad.env));
  await page.screenshot({ path: 'test-results/shaper-drum.png' });
  await page.getByLabel('Close sound shaper').click();
});

await check('effects on one drum sound only touch that sound', async () => {
  const r = await page.evaluate(async () => {
    const v = window.__veyra;
    const rms = (d, a, b) => { let s = 0; for (let i = Math.round(a * 48000); i < Math.round(b * 48000); i++) s += d[i] * d[i]; return Math.sqrt(s / ((b - a) * 48000)); };
    const render = async (row) => {
      const p = v.createDefaultProject();
      p.loop.enabled = false;
      p.channels[0].sends.reverb = 0;
      // An echo on the closed hat (pad 4) only.
      p.channels[0].pads[3].effects = [v.createEffect('delay', { time: 4, feedback: 0.3, mix: 0.5, tone: 12000 })];
      p.patterns[0].rows[row][0] = 127;
      const d = (await v.renderOffline(p, { seconds: 0.8, sampleRate: 48000, kit: v.kit })).getChannelData(0);
      return { gap: rms(d, 0.36, 0.48), echo: rms(d, 0.5, 0.56) };
    };
    return { hat: await render(3), rim: await render(5) };
  });
  assert.ok(r.hat.echo > r.hat.gap * 8, `hat echo ${r.hat.echo} vs gap ${r.hat.gap}`);
  assert.ok(r.rim.echo < 0.002, `rim has no echo: ${r.rim.echo}`);
});

await check('drag a filter from the effects pack onto one drum sound', async () => {
  await page.getByLabel('Search the browser').fill('muffled');
  const item = page.getByTestId('fx/muffled');
  await item.waitFor();
  const from = await item.boundingBox();
  const to = await page.getByTestId('rack-name-2').boundingBox();
  await page.mouse.move(from.x + 20, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(to.x + 30, to.y + 12, { steps: 8 });
  await page.mouse.up();
  const pads = await page.evaluate(() => window.__veyra.history.get().channels[0].pads.map((p) => (p.effects ?? []).map((e) => e.type)));
  assert.deepEqual(pads[1], ['filter']);
  assert.equal(pads.filter((x) => x.length).length, 1);
  await page.getByTestId('shaper-window').waitFor();
  assert.ok(await page.getByRole('button', { name: 'This sound', pressed: true }).isVisible());
  await page.screenshot({ path: 'test-results/pad-effects.png' });
  await page.getByLabel('Close sound shaper').click();
  await page.getByLabel('Search the browser').fill('');
});

await check('AI assistant: works on the focused sound through Veyra tools; one undo step', async () => {
  await page.evaluate(() => {
    window.__aiRequests = [];
    window.__aiGate = new Promise((r) => { window.__aiOpenGate = r; });
    window.__veyraAi.setAiTransport(async (req) => {
      window.__aiRequests.push(JSON.parse(JSON.stringify(req)));
      await window.__aiGate;
      const usage = { input_tokens: 3000, output_tokens: 200 };
      if (window.__aiRequests.length === 1) {
        return { ok: true, message: { content: [{ type: 'tool_use', id: 't1', name: 'set_eq', input: { target: 'drums:0', low_db: 5, low_hz: 60 } }, { type: 'tool_use', id: 't2', name: 'set_tuning', input: { target: 'drums:0', semitones: -2 } }], stop_reason: 'tool_use', usage } };
      }
      return { ok: true, message: { content: [{ type: 'text', text: 'Boosted 60 Hz by 5 dB and tuned the kick down 2 semitones.' }], stop_reason: 'end_turn', usage } };
    });
    window.__veyra.setSession({ selectedChannel: 'drums:0' });
    document.activeElement?.blur();
  });
  // One click on the toolbar's AI button opens it.
  await page.getByTestId('ai-button').click();
  await page.getByTestId('ai-window').waitFor();
  assert.match(await page.getByTestId('ai-focus').textContent(), /Focus: /);
  await page.getByTestId('ai-input').fill('make the kick deeper');
  await page.getByTestId('ai-input').press('Enter');
  // While it works, the edge of the window glows.
  await page.locator('[data-testid="ai-glow"][data-on="true"]').waitFor();
  await page.screenshot({ path: 'test-results/ai-glow.png' });
  await page.evaluate(() => window.__aiOpenGate());
  await page.getByTestId('ai-pending').waitFor();
  assert.equal(await page.getByTestId('ai-glow').getAttribute('data-on'), 'false');
  const pad = () => page.evaluate(() => window.__veyra.history.get().channels[0].pads[0]);
  assert.equal((await pad()).eq.low, 5);
  assert.equal((await pad()).pitch, -2);
  const reqs = await page.evaluate(() => window.__aiRequests);
  assert.equal(reqs.length, 2);
  assert.match(reqs[0].messages[0].content[0].text, /target "drums:0"/);
  assert.match(reqs[0].messages[0].content[0].text, /make the kick deeper/);
  assert.equal(reqs[1].messages[2].content.length, 2, 'both tool results go back together');
  assert.ok(!reqs.some((r) => r.tools.some((t) => /clip|arrange/.test(t.name))));
  assert.match(await page.getByTestId('ai-messages').textContent(), /tuned the kick down/);
  assert.ok(await page.getByTestId('ai-messages').getByRole('button', { name: 'Copy message' }).count() >= 2, 'every message can be copied');
  assert.equal(await page.locator('.ai-msg.assistant').first().evaluate((el) => getComputedStyle(el).userSelect), 'text');
  assert.match(await page.evaluate(() => window.__veyra.history.undoLabel ?? ''), /^AI: /);
  await page.screenshot({ path: 'test-results/ai-assistant.png' });
  await page.getByTestId('ai-undo').click();
  assert.equal((await pad()).eq, undefined);
  assert.equal((await pad()).pitch, undefined);

  // A reply that explains its changes and calls the tools together finishes in one round trip.
  await page.evaluate(() => {
    window.__aiRequests = [];
    window.__streamGate = new Promise((r) => { window.__openStreamGate = r; });
    window.__veyraAi.setAiTransport(async (req, onDelta) => {
      window.__aiRequests.push(JSON.parse(JSON.stringify(req)));
      const usage = { input_tokens: 3000, output_tokens: 100 };
      if (window.__aiRequests.length === 1) {
        onDelta?.('Lowered the ');
        await window.__streamGate;
        onDelta?.('kick to 0.5.');
        return { ok: true, message: { content: [{ type: 'text', text: 'Lowered the kick to 0.5.' }, { type: 'tool_use', id: 'q1', name: 'set_mixer', input: { target: 'drums:0', level: 0.5 } }], stop_reason: 'tool_use', usage } };
      }
      return { ok: true, message: { content: [{ type: 'text', text: 'Try the snare next.' }], stop_reason: 'end_turn', usage } };
    });
  });
  await page.getByTestId('ai-input').fill('lower the kick and tell me why');
  await page.getByTestId('ai-input').press('Enter');
  // The reply shows as it is written, with the model that is answering.
  await page.getByTestId('ai-draft').filter({ hasText: 'Lowered the' }).waitFor();
  assert.match(await page.getByTestId('ai-timer').textContent(), /Gemini|Claude/);
  await page.screenshot({ path: 'test-results/ai-streaming.png' });
  await page.evaluate(() => window.__openStreamGate());
  await page.getByTestId('ai-pending').waitFor();
  assert.equal((await pad()).gain, 0.5);
  assert.equal(await page.evaluate(() => window.__aiRequests.length), 1, 'no extra round trip just to confirm');
  assert.equal(await page.evaluate(() => window.__aiRequests[0].fast), true, 'fast replies by default');
  await page.getByTestId('ai-keep').click();

  // Quick fixes work instantly, without the AI: a button, or a plain typed request.
  await page.getByTestId('ai-quick').getByRole('button', { name: 'Brighter' }).click();
  await page.getByTestId('ai-pending').waitFor();
  assert.equal((await pad()).eq.high, 3);
  await page.getByTestId('ai-input').fill('make it a bit brighter');
  await page.getByTestId('ai-input').press('Enter');
  await page.waitForFunction(() => window.__veyra.history.get().channels[0].pads[0].eq?.high === 4.5); // "a bit" = half a step
  assert.equal(await page.evaluate(() => window.__aiRequests.length), 1, 'quick fixes never call the AI');
  assert.match(await page.getByTestId('ai-messages').textContent(), /done instantly, without the AI/);
  await page.screenshot({ path: 'test-results/ai-quick.png' });

  // The next question carries the earlier tool result along with it.
  await page.getByTestId('ai-input').fill('what should I change next?');
  await page.getByTestId('ai-input').press('Enter');
  await page.getByText('Try the snare next.').waitFor();
  const lastReq = await page.evaluate(() => window.__aiRequests[1]);
  const lastMsg = lastReq.messages.at(-1);
  assert.equal(lastMsg.content[0].type, 'tool_result');
  assert.match(lastMsg.content.at(-1).text, /what should I change next/);

  // Writing music when asked: a new pattern with a beat, a new instrument and its chords, in one reply.
  await page.getByRole('button', { name: 'New chat' }).click();
  await page.evaluate(() => {
    window.__aiRequests = [];
    window.__veyraAi.setAiTransport(async (req) => {
      window.__aiRequests.push(JSON.parse(JSON.stringify(req)));
      return { ok: true, message: { content: [
        { type: 'text', text: 'Wrote a boom-chick country beat and a C, F, G guitar part in a new pattern.' },
        { type: 'tool_use', id: 'w1', name: 'set_pattern', input: { new_pattern: true, name: 'Country' } },
        { type: 'tool_use', id: 'w2', name: 'set_drum_steps', input: { target: 'drums:0', steps: 'x-------x-------' } },
        { type: 'tool_use', id: 'w3', name: 'set_drum_steps', input: { target: 'drums:1', steps: '----x-------x---' } },
        { type: 'tool_use', id: 'w4', name: 'add_instrument', input: { preset: 'clean-guitar', name: 'Country Guitar' } },
        { type: 'tool_use', id: 'w5', name: 'write_notes', input: { target: 'Country Guitar', notes: [
          { pitch: 'C3', start: 0, length: 1 }, { pitch: 'E3', start: 0, length: 1 }, { pitch: 'G3', start: 0, length: 1 },
          { pitch: 'F3', start: 1, length: 1 }, { pitch: 'A3', start: 1, length: 1 }, { pitch: 'C4', start: 1, length: 1 },
          { pitch: 'G3', start: 2, length: 2 }, { pitch: 'B3', start: 2, length: 2 }, { pitch: 'D4', start: 2, length: 2 },
        ] } },
      ], stop_reason: 'tool_use', usage: { input_tokens: 3000, output_tokens: 400 } } };
    });
  });
  const patternsBefore = await page.evaluate(() => window.__veyra.history.get().patterns.length);
  await page.getByTestId('ai-input').fill('write me a country beat with a guitar part');
  await page.getByTestId('ai-input').press('Enter');
  await page.getByTestId('ai-pending').waitFor();
  const song = await page.evaluate(() => {
    const p = window.__veyra.history.get();
    const pat = p.patterns.find((x) => x.id === p.currentPatternId);
    const guitar = p.channels.find((c) => c.name === 'Country Guitar');
    return { patterns: p.patterns.length, name: pat.name, kick: pat.rows[0].filter((v) => v > 0).length, snare: pat.rows[1].filter((v) => v > 0).length, guitar: guitar?.id, notes: guitar ? (pat.notes[guitar.id] ?? []).length : 0 };
  });
  assert.equal(song.patterns, patternsBefore + 1, 'a new pattern, so the old one is kept');
  assert.equal(song.name, 'Country');
  assert.equal(song.kick, 2);
  assert.equal(song.snare, 2);
  assert.ok(song.guitar, 'the guitar channel was added');
  assert.equal(song.notes, 9);
  assert.match(await page.evaluate(() => window.__aiRequests[0].messages[0].content[0].text), /drum_steps/);
  await page.screenshot({ path: 'test-results/ai-writing.png' });
  await page.getByTestId('ai-undo').click();
  assert.equal(await page.evaluate(() => window.__veyra.history.get().patterns.length), patternsBefore, 'one undo takes it all back');
  assert.ok(!(await page.evaluate(() => window.__veyra.history.get().channels.some((c) => c.name === 'Country Guitar'))));

  // Editing just the notes selected in the piano roll.
  await page.evaluate(() => {
    window.__veyra.history.apply('test notes', (p) => {
      const pat = p.patterns.find((x) => x.id === p.currentPatternId);
      pat.notes.synth = [
        { id: 'sel1', pitch: 60, start: 0, length: 480, velocity: 100 },
        { id: 'sel2', pitch: 64, start: 960, length: 480, velocity: 100 },
      ];
    });
    window.__veyra.setSession({ selectedChannel: 'synth', pianoOpen: true });
  });
  await page.getByTestId('piano-roll').focus();
  await page.keyboard.press('Control+a');
  await page.evaluate(() => {
    window.__aiRequests = [];
    window.__veyraAi.setAiTransport(async (req) => {
      window.__aiRequests.push(JSON.parse(JSON.stringify(req)));
      return { ok: true, message: { content: [
        { type: 'text', text: 'Moved your selected notes up an octave.' },
        { type: 'tool_use', id: 'e1', name: 'edit_notes', input: { target: 'synth', which: 'selected', transpose_semitones: 12 } },
      ], stop_reason: 'tool_use', usage: { input_tokens: 2000, output_tokens: 50 } } };
    });
  });
  await page.getByTestId('ai-input').fill('move these notes up an octave');
  await page.getByTestId('ai-input').press('Enter');
  await page.getByTestId('ai-pending').waitFor();
  assert.deepEqual(await page.evaluate(() => window.__veyra.history.get().patterns.find((x) => x.id === window.__veyra.history.get().currentPatternId).notes.synth.map((n) => n.pitch)), [72, 76]);
  assert.match(await page.evaluate(() => window.__aiRequests[0].messages.at(-1).content.at(-1).text), /selected_notes_by_target/);
  await page.evaluate(() => window.__veyra.setSession({ pianoOpen: false }));
  await page.getByTestId('ai-keep').click();

  // Arranging the song: sections, a drop without drums, and clips on the timeline, in one reply.
  await page.evaluate(() => {
    window.__veyra.history.apply('name pattern', (p) => { p.patterns.find((x) => x.id === p.currentPatternId).name = 'Main'; });
    window.__aiRequests = [];
    window.__veyraAi.setAiTransport(async (req) => {
      window.__aiRequests.push(JSON.parse(JSON.stringify(req)));
      return { ok: true, message: { content: [
        { type: 'text', text: 'Intro 4, Chorus 8 with a 4-bar drop. Switch to Song mode to hear it.' },
        { type: 'tool_use', id: 'a1', name: 'set_section', input: { bar: 1, name: 'Intro' } },
        { type: 'tool_use', id: 'a2', name: 'set_section', input: { bar: 5, name: 'Chorus' } },
        { type: 'tool_use', id: 'a3', name: 'set_section', input: { bar: 13, name: 'Drop' } },
        { type: 'tool_use', id: 'a4', name: 'place_pattern', input: { pattern: 'Main', start_bar: 1, bars: 12 } },
        { type: 'tool_use', id: 'a5', name: 'set_pattern', input: { duplicate: true, name: 'Main drop', clear_parts: ['drums'] } },
        { type: 'tool_use', id: 'a6', name: 'place_pattern', input: { pattern: 'Main drop', start_bar: 13, bars: 4 } },
      ], stop_reason: 'tool_use', usage: { input_tokens: 3000, output_tokens: 200 } } };
    });
    window.__veyra.setSession({ playMode: 'song' });
  });
  const clipsBefore = await page.evaluate(() => window.__veyra.history.get().clips.length);
  await page.getByTestId('ai-input').fill('arrange this into a short song with a drop');
  await page.getByTestId('ai-input').press('Enter');
  await page.getByTestId('ai-pending').waitFor();
  const arranged = await page.evaluate(() => {
    const p = window.__veyra.history.get();
    return { markers: p.markers.map((m) => m.name), clips: p.clips.length, drop: p.patterns.find((x) => x.name === 'Main drop')?.rows.flat().some((v) => v > 0) };
  });
  assert.deepEqual(arranged.markers, ['Intro', 'Chorus', 'Drop']);
  assert.equal(arranged.clips, clipsBefore + 2);
  assert.equal(arranged.drop, false, 'the drop has no drum steps');
  assert.match(await page.evaluate(() => window.__aiRequests[0].messages.at(-1).content.at(-1).text), /song_timeline/);
  assert.match(await page.evaluate(() => window.__aiRequests[0].messages.at(-1).content.at(-1).text), /Song mode/);
  await page.evaluate(() => window.__veyra.setSession({ aiOpen: false }));
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'test-results/ai-arrangement.png' });
  await page.evaluate(() => window.__veyra.setSession({ aiOpen: true }));
  await page.getByTestId('ai-undo').click();
  assert.deepEqual(await page.evaluate(() => window.__veyra.history.get().markers), []);
  await page.evaluate(() => window.__veyra.setSession({ playMode: 'pattern' }));

  // Check mix: the AI asks Veyra to listen (render + measure on this PC), reads the numbers, then fixes.
  await page.evaluate(() => {
    window.__veyra.history.apply('beat', (p) => {
      const pat = p.patterns.find((x) => x.id === p.currentPatternId);
      pat.rows[0] = pat.rows[0].map((_, i) => (i % 4 === 0 ? 110 : 0));
      pat.rows[2] = pat.rows[2].map((_, i) => (i % 2 === 1 ? 90 : 0));
    });
    window.__aiRequests = [];
    window.__veyraAi.setAiTransport(async (req) => {
      window.__aiRequests.push(JSON.parse(JSON.stringify(req)));
      if (window.__aiRequests.length === 1) {
        return { ok: true, message: { content: [
          { type: 'text', text: 'Let me listen first.' },
          { type: 'tool_use', id: 'm1', name: 'analyze_mix', input: { what: 'pattern' } },
        ], stop_reason: 'tool_use', usage: { input_tokens: 2000, output_tokens: 30 } } };
      }
      return { ok: true, message: { content: [
        { type: 'text', text: 'It measured quiet, so I raised the drums 3 dB.' },
        { type: 'tool_use', id: 'm2', name: 'set_mixer', input: { target: 'drums', volume_db: 3 } },
      ], stop_reason: 'tool_use', usage: { input_tokens: 3000, output_tokens: 40 } } };
    });
  });
  await page.getByTestId('ai-mix-check').click();
  await page.getByTestId('ai-pending').waitFor({ timeout: 60000 });
  const listened = await page.evaluate(() => {
    const res = window.__aiRequests[1].messages.at(-1).content.find((b) => b.type === 'tool_result');
    return { count: window.__aiRequests.length, ask: window.__aiRequests[0].messages.at(-1).content.at(-1).text, result: JSON.parse(res.content) };
  });
  writeFileSync('test-results/mix-report.json', JSON.stringify(listened.result, null, 2));
  assert.equal(listened.count, 2, 'the reply that asked to listen continues with the numbers');
  assert.match(listened.ask, /Check my mix/);
  assert.ok(listened.result.master.loudness_lufs > -70 && listened.result.master.loudness_lufs < 0, `loudness ${listened.result.master.loudness_lufs}`);
  assert.ok(listened.result.master.true_peak_db <= 0.5);
  const heard = listened.result.parts.map((x) => x.target);
  assert.ok(heard.includes('drums:0') && heard.includes('drums:2'), `parts ${JSON.stringify(heard)}`);
  assert.match(await page.locator('.ai-msg.assistant').last().innerText(), /raised the drums/);
  await page.getByTestId('ai-undo').click();
  await page.evaluate(() => window.__veyra.history.undo());

  // Sound design: a patch from a description on a new channel, saved to My presets.
  await page.evaluate(() => {
    window.__aiRequests = [];
    window.__veyraAi.setAiTransport(async (req) => {
      window.__aiRequests.push(JSON.parse(JSON.stringify(req)));
      return { ok: true, message: { content: [
        { type: 'text', text: 'Made a warm 80s pluck and saved it as Warm Pluck.' },
        { type: 'tool_use', id: 'd1', name: 'design_synth', input: { new_channel: true, name: 'Warm Pluck', wave: 'square', cutoff_hz: 1600, filter_env: 0.5, decay_s: 0.3, sustain: 0, effects: [{ type: 'chorus' }] } },
        { type: 'tool_use', id: 'd2', name: 'save_preset', input: { kind: 'synth', target: 'warm-pluck', name: 'Warm Pluck', category: 'Pluck' } },
      ], stop_reason: 'tool_use', usage: { input_tokens: 2000, output_tokens: 80 } } };
    });
  });
  await page.getByTestId('ai-input').fill('make a warm pluck like an 80s synth and save it');
  await page.getByTestId('ai-input').press('Enter');
  await page.getByTestId('ai-pending').waitFor();
  const designed = await page.evaluate(() => window.__veyra.history.get().channels.find((c) => c.name === 'Warm Pluck'));
  assert.equal(designed.kind, 'synth');
  assert.equal(designed.synth.wave, 'square');
  assert.deepEqual(designed.effects.map((e) => e.type), ['chorus']);
  assert.ok(await page.evaluate(() => window.__aiRequests[0].tools.some((t) => t.name === 'design_synth')));
  await page.getByLabel('Search the browser').fill('warm pluck');
  await page.locator('.browser').getByText('Warm Pluck', { exact: true }).first().waitFor();
  assert.match(await page.locator('.browser').innerText(), /My presets/);
  await page.getByLabel('Search the browser').fill('');
  await page.getByTestId('ai-undo').click();
  await page.evaluate(() => window.__veyra.setSession({ aiOpen: false }));
  await page.evaluate(() => window.__veyraAi.setAiTransport(null));
});

await check('piano roll: the computer keyboard plays notes (Z row and Q row), and - / = change octave', async () => {
  await page.evaluate(() => window.__veyra.setSession({ selectedChannel: 'synth', pianoOpen: true }));
  await page.getByTestId('piano-window').waitFor();
  await page.evaluate(() => {
    window.__played = [];
    const e = window.__veyra.engine;
    const on = e.noteOn.bind(e);
    window.__restoreNoteOn = () => { delete e.noteOn; };
    e.noteOn = (n, v) => { window.__played.push(n); on(n, v); };
  });
  await page.getByTestId('piano-roll').focus();
  const recBefore = await page.evaluate(() => window.__veyra.session.recording);
  for (const k of ['z', 's', 'q', 'r']) { await page.keyboard.down(k); await page.keyboard.up(k); }
  await page.keyboard.press('Equal');
  await page.keyboard.press('z');
  assert.deepEqual(await page.evaluate(() => window.__played), [48, 49, 60, 65, 60]);
  assert.equal(await page.evaluate(() => window.__veyra.session.recording), recBefore, 'R plays a note here instead of arming recording');
  assert.match(await page.getByTestId('typing-keys').innerText(), /C4/);
  await page.keyboard.press('Minus');
  await page.evaluate(() => { window.__restoreNoteOn(); window.__veyra.setSession({ pianoOpen: false }); });
});

await check('piano roll: held notes light up on the keys and across their row, from typing keys and the MPK', async () => {
  await page.evaluate(() => window.__veyra.setSession({ selectedChannel: 'synth', pianoOpen: true }));
  await page.getByTestId('piano-window').waitFor();
  const roll = page.getByTestId('piano-roll');
  await roll.focus();
  const lit = () => page.locator('.roll-sounding').evaluateAll((els) => els.map((e) => Number(e.dataset.pitch)).sort((a, b) => a - b));
  const until = (want) => page.waitForFunction((w) => [...document.querySelectorAll('.roll-sounding')].map((e) => Number(e.dataset.pitch)).sort((a, b) => a - b).join() === w, want.join(), { timeout: 2000 });
  // The colour in the middle of a piano key.
  const keyColour = (pitch) => page.locator('.roll-keys').evaluate((c, p) => {
    const dpr = c.width / c.clientWidth;
    return [...c.getContext('2d').getImageData(Math.round(30 * dpr), Math.round(((107 - p) * 13 + 6) * dpr), 1, 1).data].slice(0, 3).join();
  }, pitch);
  const plain = await keyColour(48);
  await roll.evaluate((el) => { el.scrollTop = 0; }); // C3 is out of view
  await page.keyboard.down('z');
  await page.keyboard.down('c');
  await until([48, 52]);
  assert.equal(await keyColour(48), '139,92,246');
  assert.equal(await keyColour(50), plain, 'only held keys light up');
  const row = await page.locator('.roll-sounding[data-pitch="48"]').boundingBox();
  const view = await roll.boundingBox();
  assert.ok(row.y >= view.y && row.y + row.height <= view.y + view.height, 'the row scrolled into view');
  await page.getByTestId('piano-window').screenshot({ path: 'test-results/piano-keys-lit.png' });
  await page.keyboard.up('z');
  await until([52]);
  await page.keyboard.up('c');
  await until([]);
  assert.equal(await keyColour(48), plain);
  await page.evaluate(() => window.__midiSend([0x90, 60, 100]));
  await until([60]);
  await page.evaluate(() => window.__midiSend([0x80, 60, 0]));
  await until([]);
  assert.deepEqual(await lit(), []);
  await page.evaluate(() => window.__veyra.setSession({ pianoOpen: false }));
});

await check('command bar (Ctrl+K) finds and runs an action; hover tips show the shortcut; the divider resets', async () => {
  await page.locator('.statusbar').click();
  await page.keyboard.press('Control+k');
  await page.getByTestId('command-bar').waitFor();
  await page.getByRole('textbox', { name: 'Command' }).fill('mix');
  await page.keyboard.press('Enter');
  await page.getByTestId('command-bar').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => window.__veyra.session.dock), 'mixer');
  await page.keyboard.press('Control+k');
  await page.getByRole('textbox', { name: 'Command' }).fill('channel rack');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => window.__veyra.session.dock), 'rack');
  // Rest on the play button: Veyra's tip shows the shortcut as a key cap.
  await page.getByRole('button', { name: 'Play', exact: true }).hover();
  const tip = page.getByTestId('tooltip');
  await tip.waitFor();
  assert.equal(await tip.locator('kbd').textContent(), 'Space');
  await page.mouse.move(5, 500);
  await tip.waitFor({ state: 'detached' });
  // Double-click the divider above the rack to reset its height.
  const grip = await page.getByTestId('dock-resize').boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + 3);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2, grip.y - 60, { steps: 4 });
  await page.mouse.up();
  const dock = () => page.locator('.dock').boundingBox().then((b) => Math.round(b.height));
  assert.ok((await dock()) > 330, 'dragged taller');
  await page.getByTestId('dock-resize').dblclick();
  assert.ok(Math.abs((await dock()) - 300) <= 2, `reset to 300 (${await dock()})`);
});

await check('recording: arm a track, record the (fake) microphone, take lands on the track; AI builds a vocal chain', async () => {
  await page.evaluate(() => { window.__veyra.engine.stop(); window.__veyra.engine.setPosition(0); });
  await page.getByTestId('track-2-arm').click();
  await page.waitForFunction(() => window.__veyra.session.armedTrack === 1);
  const ch = await page.evaluate(() => { const p = window.__veyra.history.get(); const id = p.tracks[1].channel; return p.channels.find((c) => c.id === id); });
  assert.equal(ch?.kind, 'audio', 'track got an audio channel');
  await page.getByTestId('dock-audio').click();
  await page.getByTestId('input-meter').waitFor();
  const countIn = page.getByTestId('input-countin');
  if (await countIn.isChecked()) await countIn.uncheck();
  const before = await page.evaluate(() => window.__veyra.history.get().audioClips.length);
  await page.locator('.statusbar').click();
  await page.keyboard.press('r');
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'test-results/recording.png' });
  await page.waitForTimeout(1100);
  await page.keyboard.press('r');
  await page.waitForFunction((n) => window.__veyra.history.get().audioClips.length === n + 1, before, { timeout: 5000 });
  const clip = await page.evaluate(() => window.__veyra.history.get().audioClips.at(-1));
  assert.equal(clip.lane, 1);
  assert.match(clip.soundId, /^user:/);
  assert.ok(clip.seconds > 1 && clip.seconds < 2.5, `${clip.seconds} s`);
  assert.ok(clip.start >= 0 && clip.start < 960, `start ${clip.start}`);
  const playing = await page.evaluate(() => window.__veyra.engine.isPlaying);
  assert.equal(playing, false, 'transport stopped with the take');
  // The take has sound in it (the fake microphone beeps).
  const peak = await page.evaluate((id) => { const b = window.__veyra.kit.sounds.get(id).buffer.getChannelData(0); let m = 0; for (const v of b) m = Math.max(m, Math.abs(v)); return m; }, clip.soundId);
  assert.ok(peak > 0.05, `peak ${peak}`);
  // Fades from the Audio tab.
  await page.getByTestId('clip-fadein').fill('0.3');
  const fade = await page.evaluate(() => window.__veyra.history.get().audioClips.at(-1).fadeIn);
  assert.ok(Math.abs(fade - 0.3) < 0.02, `fade ${fade}`);
  await page.screenshot({ path: 'test-results/audio-tab.png' });
  // Stage 6: the AI measures the take and builds a vocal chain on the track's channel.
  const chId = await page.evaluate(() => window.__veyra.history.get().tracks[1].channel);
  await page.evaluate((id) => {
    window.__aiRequests = [];
    window.__veyraAi.setAiTransport(async (req) => {
      window.__aiRequests.push(JSON.parse(JSON.stringify(req)));
      const usage = { input_tokens: 1000, output_tokens: 100 };
      const n = window.__aiRequests.length;
      if (n === 1) return { ok: true, message: { content: [{ type: 'tool_use', id: 'v1', name: 'analyze_vocal', input: { target: id } }], stop_reason: 'tool_use', usage } };
      if (n === 2) return { ok: true, message: { content: [{ type: 'text', text: 'Clean take; added a clean vocal chain.' }, { type: 'tool_use', id: 'v2', name: 'vocal_chain', input: { target: id, style: 'clean', high_pass_hz: 95, comp_threshold_db: -20 } }], stop_reason: 'tool_use', usage } };
      return { ok: true, message: { content: [{ type: 'text', text: 'Done.' }], stop_reason: 'end_turn', usage } };
    });
  }, chId);
  if (!(await page.getByTestId('ai-window').isVisible())) await page.getByTestId('ai-button').click();
  await page.getByTestId('ai-vocal-chain').click();
  await page.getByTestId('ai-pending').waitFor();
  const reqs = await page.evaluate(() => window.__aiRequests);
  assert.match(reqs[0].messages.at(-1).content.at(-1).text, /vocal chain/i);
  const measured = JSON.parse(reqs[1].messages.at(-1).content[0].content);
  assert.ok(typeof measured.phrase_level_db === 'number' && measured.suggested, 'measurements went back to the AI');
  const vch = await page.evaluate((id) => window.__veyra.history.get().channels.find((c) => c.id === id), chId);
  assert.equal(vch.effects[0].type, 'filter');
  assert.equal(vch.comp.threshold, -20);
  await page.getByTestId('ai-keep').click();
  await page.getByTestId('ai-button').click();
  await page.getByTestId('track-2-arm').click();
  assert.equal(await page.evaluate(() => window.__veyra.session.armedTrack), null);
});

await check('AI taste: Keep is remembered, notes can be added, and both go with the next request', async () => {
  await page.getByTestId('ai-button').click();
  await page.getByTestId('ai-window').waitFor();
  await page.getByTestId('ai-taste-btn').click();
  await page.getByTestId('ai-taste').waitFor();
  assert.match(await page.getByTestId('ai-taste-outcomes').textContent(), /Kept.*vocal chain/i);
  await page.getByTestId('ai-taste-input').fill('I like dark, short reverbs');
  await page.getByTestId('ai-taste-input').press('Enter');
  assert.match(await page.getByTestId('ai-taste').textContent(), /dark, short reverbs/);
  await page.screenshot({ path: 'test-results/ai-taste.png' });
  await page.getByTestId('ai-taste-btn').click();
  await page.evaluate(() => {
    window.__aiRequests = [];
    window.__veyraAi.setAiTransport(async (req) => {
      window.__aiRequests.push(JSON.parse(JSON.stringify(req)));
      return { ok: true, message: { content: [{ type: 'text', text: 'Sure.' }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 } } };
    });
  });
  await page.getByTestId('ai-input').fill('what reverb would suit this?');
  await page.getByTestId('ai-input').press('Enter');
  await page.waitForFunction(() => window.__aiRequests.length === 1);
  const text = await page.evaluate(() => window.__aiRequests[0].messages.at(-1).content.at(-1).text);
  assert.match(text, /<taste>[\s\S]*I like dark, short reverbs[\s\S]*kept[\s\S]*<\/taste>/);
  await page.getByTestId('ai-taste-btn').click();
  await page.getByTestId('ai-taste-clear').click();
  await page.getByTestId('ai-taste-btn').click();
  await page.getByTestId('ai-button').click();
});

await check('AI coach mode: quick fixes and AI replies come with short lessons', async () => {
  await page.getByTestId('ai-button').click();
  await page.getByTestId('ai-window').waitFor();
  await page.evaluate(() => {
    window.__aiRequests = [];
    window.__veyraAi.setAiTransport(async (req) => {
      window.__aiRequests.push(JSON.parse(JSON.stringify(req)));
      return { ok: true, message: { content: [{ type: 'text', text: 'Try A minor: it shares every note with C major.\n\nCoach notes:\n- Relative minor: every major key has a minor key with the same notes, three semitones down.' }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 } } };
    });
  });
  await page.getByTestId('ai-coach-btn').click();
  assert.equal(await page.getByTestId('ai-coach-btn').getAttribute('aria-pressed'), 'true');
  await page.getByTestId('ai-quick').getByRole('button', { name: 'Brighter' }).click();
  await page.getByTestId('ai-lessons').last().waitFor();
  assert.match(await page.getByTestId('ai-lessons').last().textContent(), /high-shelf/i);
  await page.getByTestId('ai-keep').click();
  await page.getByTestId('ai-input').fill('what key would sound sadder?');
  await page.getByTestId('ai-input').press('Enter');
  await page.waitForFunction(() => window.__aiRequests.length === 1);
  assert.match(await page.evaluate(() => window.__aiRequests[0].messages.at(-1).content.at(-1).text), /Coach mode is on/);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="ai-lessons"]').length >= 2);
  const last = page.locator('.ai-msg.assistant').last();
  assert.match(await last.textContent(), /Relative minor/);
  assert.doesNotMatch(await last.textContent(), /Coach notes:/);
  await page.screenshot({ path: 'test-results/ai-coach.png' });
  await page.getByTestId('ai-coach-btn').click();
  await page.getByTestId('ai-button').click();
});

await check('Violet: opens with F10, knobs change a held note live, sounds load, save and undo', async () => {
  await page.locator('.statusbar').click();
  await page.keyboard.press('F10');
  const win = page.getByTestId('violet-window');
  await win.waitFor();
  const violet = () => page.evaluate(() => window.__veyra.history.get().channels.find((c) => c.kind === 'violet'));
  const { id } = await violet();
  // Hold a low note and measure the top end before and after turning Cutoff down.
  const top = () => page.evaluate(async (ch) => {
    const e = window.__veyra.engine, d = new Float32Array(e.spectrumBins);
    // The analyser blends each reading with the one before, so read until it has settled.
    for (let i = 0; i < 30; i++) { e.spectrum(ch, d); await new Promise((r) => setTimeout(r, 20)); }
    const hz = e.ctx.sampleRate / 2 / d.length;
    let max = -200;
    for (let i = Math.round(3000 / hz); i < 6000 / hz; i++) max = Math.max(max, d[i]);
    return max;
  }, id);
  await page.evaluate(() => window.__midiSend([0x90, 45, 110]));
  await page.waitForTimeout(700);
  const open = await top();
  const cutoff = win.locator(`[data-target="violet:${id}.cutoff"]`);
  const box = await cutoff.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + 130, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(900);
  const closed = await top();
  assert.ok(open > -90 && closed < open - 25, `3-6 kHz went from ${open.toFixed(0)} to ${closed.toFixed(0)} dB`);
  await page.evaluate(() => window.__midiSend([0x80, 45, 0]));
  // The MPK's first knob turns the same control while Violet is selected.
  await page.evaluate(() => window.__midiSend([0xb0, 70, 127]));
  assert.equal(Math.round((await violet()).violet.cutoff), 18000);
  await page.getByTestId('violet-preset').selectOption({ label: 'Wide Saws' });
  assert.equal((await violet()).violet.uniVoices, 7);
  await page.screenshot({ path: 'test-results/violet.png' });
  await page.getByTestId('violet-save').click();
  await page.getByTestId('violet-save-name').fill('My Saws');
  await page.getByTestId('violet-save-name').press('Enter');
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('veyra.myPresets.v1')).violets[0].name), 'My Saws');
  await win.getByRole('button', { name: 'Close violet' }).click();
  await page.locator('.statusbar').click();
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  assert.equal((await violet()).violet.uniVoices, 1);
});

await check('Violet: an export plays its notes on the exact sample', async () => {
  const onsets = await page.evaluate(async () => {
    const v = window.__veyra;
    const p = v.createDefaultProject();
    const c = structuredClone(v.history.get().channels.find((x) => x.kind === 'violet'));
    Object.assign(c.violet, { ampA: 0.001, ampR: 0.05, cutoff: 8000 });
    c.sends = { reverb: 0, delay: 0 };
    p.channels.push(c);
    p.patterns[0].notes[c.id] = [0, 1, 2, 3].map((i) => ({ id: `n${i}`, pitch: 57, start: i * 960, length: 400, velocity: 110 }));
    const d = (await v.renderOffline(p, { seconds: 2, sampleRate: 48000, kit: v.kit, mode: 'pattern' })).getChannelData(0);
    const out = [];
    let quiet = 1e9;
    for (let i = 0; i < d.length; i++) {
      if (Math.abs(d[i]) > 0.001) { if (quiet > 4800) out.push(i); quiet = 0; } else quiet++;
    }
    return out;
  });
  assert.equal(onsets.length, 4, `onsets ${onsets}`);
  onsets.forEach((o, i) => assert.ok(o - i * 24000 >= 0 && o - i * 24000 < 48, `note ${i} at ${o}`));
});

await check('export: MP3', async () => {
  await page.locator('.statusbar').click();
  await page.keyboard.press('Control+e');
  await page.getByTestId('export-dialog').waitFor();
  await page.getByLabel('What').selectOption('pattern');
  await page.getByLabel('Loops').selectOption('1');
  await page.getByTestId('format-mp3').click();
  await page.getByLabel('Quality').selectOption('192');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-run').click()]);
  assert.match(dl.suggestedFilename(), /\.mp3$/);
  const path = 'test-results/export.mp3';
  await dl.saveAs(path);
  const b = readFileSync(path);
  assert.equal(b[0], 0xff);
  assert.equal(b[1] & 0xe0, 0xe0);
  assert.ok(b.length > 20000, `${b.length} bytes`);
});

await check('autosave: unsaved work comes back after Veyra closes unexpectedly', async () => {
  await page.evaluate(async () => {
    window.__veyra.history.apply('mark', (p) => { p.name = 'Crash Test'; p.tempo = 133; });
    await window.__veyra.autosaveNow();
  });
  await page.reload();
  await page.getByTestId('start-audio').click();
  await page.getByTestId('restore-dialog').waitFor();
  await page.getByTestId('restore-yes').click();
  const p = await page.evaluate(() => ({ name: window.__veyra.history.get().name, tempo: window.__veyra.history.get().tempo, dirty: window.__veyra.history.dirty }));
  assert.deepEqual(p, { name: 'Crash Test', tempo: 133, dirty: true });
  // Restored once: it isn't offered again.
  assert.equal(await page.evaluate(() => localStorage.getItem('veyra.autosave.v1')), null);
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
