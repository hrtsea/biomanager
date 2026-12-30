// Ego-browser script: operate the chemistry module and capture a CDP screencast.
const fs = await import('node:fs/promises');
const path = await import('node:path');

const OUT = 'E:/steven/Documents/zotlab/biomanager/.scratch/ego-demo';
const FRAMES = path.join(OUT, 'frames');
await fs.rm(FRAMES, { recursive: true, force: true });
await fs.mkdir(FRAMES, { recursive: true });

const task = await useTaskSpace('chem-formulation-recipe-demo');
const page = task.page('p1');
const steps = [];
let frameNo = 0;
let stage = 'start';

async function drain() {
  const events = await page.events();
  for (const ev of events) {
    if (ev.method !== 'Page.screencastFrame') continue;
    await page.cdp('Page.screencastFrameAck', { sessionId: ev.params.sessionId });
    const name = `frame_${String(++frameNo).padStart(4, '0')}.jpg`;
    await fs.writeFile(path.join(FRAMES, name), Buffer.from(ev.params.data, 'base64'));
    steps.push({ frame: frameNo, stage });
  }
}

async function pause(ms, label) {
  stage = label;
  const end = Date.now() + ms;
  while (Date.now() < end) {
    await drain();
    await page.waitForTimeout(120);
  }
  await drain();
}

async function act(fn, label) {
  stage = label;
  await fn();
  await drain();
}

async function scrollTo(selector) {
  await page.evaluate((sel) => {
    document.querySelector(sel)?.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, selector);
}

await page.cdp('Page.enable');
await page.cdp('Page.startScreencast', { format: 'jpeg', quality: 80, maxWidth: 1280, everyNthFrame: 1 });

try {
  // Close any leftover dialog from probing.
  const cancel = 'dialog.bio-dialog button[type="button"]';
  if (await page.evaluate((s) => !!document.querySelector(s), cancel)) {
    await page.click(cancel);
  }

  // 1. Recipes library is upstream core functionality.
  await act(() => page.goto('http://127.0.0.1:5000/notebook/recipes'), '01-recipes-library');
  await pause(1800, '01-recipes-library');
  await act(() => page.click('a[href*="pbs10x"]'), '01-recipes-preset');
  await pause(1600, '01-recipes-preset');

  // 2. Chemicals database carries CAS / formula / MW.
  await act(() => page.goto('http://127.0.0.1:5000/inventory/chemicals'), '02-chemicals-database');
  await pause(1600, '02-chemicals-database');

  // 3. Notebook Formulation block: pick a reagent by CAS number.
  await act(() => page.goto('http://127.0.0.1:5000/notebook?page=8'), '03-notebook-formulation');
  await act(() => scrollTo('.nb-block-formulation'), '03-notebook-formulation');
  await pause(1400, '03-notebook-formulation');

  const row1Name = '.nb-block-formulation tbody tr[data-i="1"] input[data-c="name"]';
  await act(async () => {
    await page.click(row1Name);
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.type('77-86-1', { delay: 90 });
    const mass = page.evaluate(() => {
      const el = document.querySelector('.nb-block-formulation tbody tr[data-i="1"] input[data-c="mass"]');
      el.value = '';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await mass;
  }, '04-type-CAS-in-formulation');
  await page.waitForSelector('.nb-chem-menu', { state: 'visible', timeout: 6000 });
  await pause(1400, '04-cas-suggestion-list');
  await act(() => page.click('.nb-chem-menu [data-pick="0"]'), '05-pick-Tris-base');
  await pause(1000, '05-pick-Tris-base');

  // 4. Weigh it: moles, equivalents and wt% follow automatically.
  const row1Mass = '.nb-block-formulation tbody tr[data-i="1"] input[data-c="mass"]';
  await act(async () => {
    await page.click(row1Mass);
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.press('Backspace');
    await page.keyboard.type('12.114', { delay: 90 });
  }, '06-weigh-and-calculate');
  await pause(1600, '06-weigh-and-calculate');

  // 5. Save the formulation into the Recipes library (remove any prior demo copy first).
  const existing = await page.fetch('/notebook/api/recipes');
  const prior = (JSON.parse(existing.body).recipes || []).filter(r => r.name === 'Tris-NaCl buffer');
  for (const r of prior) {
    await page.fetch(`/notebook/api/recipes/${r.id}/delete`, { method: 'POST', body: '{}' });
  }
  await act(() => scrollTo('.nb-block-formulation [data-act="save"]'), '07-save-to-library');
  await act(() => page.click('.nb-block-formulation [data-act="save"]'), '07-save-to-library');
  await page.waitForSelector('dialog.bio-dialog input[name="value"]', { state: 'visible', timeout: 5000 });
  await act(() => page.keyboard.type('Tris-NaCl buffer', { delay: 60 }), '07-save-to-library');
  await pause(700, '07-save-to-library');
  await act(() => page.click('dialog.bio-dialog button[type="submit"]'), '07-save-to-library');
  await pause(1500, '07-save-to-library');

  // 6. Verify the saved formulation appears in the Recipes library.
  await act(() => page.goto('http://127.0.0.1:5000/notebook/recipes'), '08-recipe-in-library');
  await pause(1800, '08-recipe-in-library');
  const savedHref = await page.evaluate(() =>
    [...document.querySelectorAll('a')].find(a => a.textContent.includes('Tris-NaCl buffer'))?.getAttribute('href') || null);
  if (savedHref) {
    await act(() => page.click(`a[href="${savedHref}"]`), '08-recipe-detail');
    await pause(1500, '08-recipe-detail');
  }

  // 7. Reaction block: CAS lookup via /notebook/api/reaction.
  await act(() => page.goto('http://127.0.0.1:5000/notebook?page=8'), '09-reaction-block');
  await act(() => scrollTo('.nb-block-reaction'), '09-reaction-block');
  await pause(1000, '09-reaction-block');
  await act(() => page.evaluate(() => {
    for (const i of [0, 1, 2]) {
      for (const c of ['name', 'mw', 'weighed']) {
        const el = document.querySelector(`.nb-block-reaction tbody tr[data-i="${i}"] input[data-c="${c}"]`);
        if (el) { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); }
      }
    }
  }), '09-reaction-block');
  await pause(500, '09-reaction-block');

  const rxn0 = '.nb-block-reaction tbody tr[data-i="0"] input[data-c="name"]';
  await act(async () => {
    await page.click(rxn0);
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.press('Backspace');
    await page.keyboard.type('50-99-7', { delay: 90 });
  }, '10-reaction-CAS-glucose');
  await page.waitForFunction(() => !!document.querySelector('.nb-block-reaction tbody tr[data-i="0"] input[data-c="mw"]')?.value, undefined, { timeout: 6000 });
  await pause(1600, '10-reaction-CAS-glucose');

  const rxn2 = '.nb-block-reaction tbody tr[data-i="2"] input[data-c="name"]';
  await act(async () => {
    await page.click(rxn2);
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.press('Backspace');
    await page.keyboard.type('57-50-1', { delay: 90 });
  }, '11-reaction-CAS-sucrose');
  await page.waitForFunction(() => !!document.querySelector('.nb-block-reaction tbody tr[data-i="2"] input[data-c="mw"]')?.value, undefined, { timeout: 6000 });
  await pause(1800, '11-reaction-CAS-sucrose');
} finally {
  await drain();
  await page.cdp('Page.stopScreencast');
}

await fs.writeFile(path.join(OUT, 'steps.json'), JSON.stringify(steps, null, 2), 'utf8');
console.log('FRAMES', frameNo, 'STAGES', [...new Set(steps.map(s => s.stage))].join(', '));
console.log('LAST_URL', await page.url());
