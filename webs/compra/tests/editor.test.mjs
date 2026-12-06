import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import assert from 'node:assert/strict';

const {chromium} = createRequire(import.meta.url)('playwright');
const source = await readFile(new URL('../editor.js',import.meta.url),'utf8');

test('editor and Markdown import in Chromium', async t => {
  const b = await chromium.launch({
    executablePath: process.env.CHROME_BIN || undefined,
    args: ['--no-sandbox']
  });
  t.after(() => b.close());
  const page = await b.newPage();
  const expected = '## Preparación\n\n- **Agua**\n- *Sal*\n\n<svg onload=alert(1)>';
  await page.route('https://editor.example/**', route =>
    route.request().url().endsWith('/editor.js')
      ? route.fulfill({body:source,contentType:'text/javascript'})
      : route.fulfill({body:'<!doctype html><section id="editor"></section><section id="preview"></section>',contentType:'text/html'}));
  await page.goto('https://editor.example/');
  await page.evaluate(async md => {
    const {mountRecipeEditor,renderPreparation}=await import('/editor.js');
    window.api=mountRecipeEditor(document.querySelector('#editor'),md);
    renderPreparation(document.querySelector('#preview'),md);
  },expected);
  assert.equal(await page.locator('#preview h2').textContent(),'Preparación');
  assert.equal(await page.locator('#preview li strong').textContent(),'Agua');
  assert.equal(await page.locator('#preview li em').textContent(),'Sal');
  assert.equal(await page.locator('#preview svg').count(),0);
  assert.match(await page.locator('#preview p').textContent(),/<svg onload/);
  assert.equal(await page.evaluate(()=>window.api.getMarkdown()),expected);
  const editor=page.getByRole('textbox',{name:'Preparación'});
  await editor.fill('Corta la cebolla');
  await page.getByRole('button',{name:'Texto',exact:true}).click();
  await editor.press('Control+a');
  await page.getByRole('button',{name:'Negrita'}).click();
  assert.match(await page.evaluate(()=>window.api.getMarkdown()),/\*\*Corta la cebolla\*\*/);
  await page.getByRole('button',{name:'Viñetas'}).click();
  const withBullet=await page.evaluate(()=>window.api.getMarkdown());
  assert.match(withBullet,/^- /);
  const file=page.locator('input[type=file]');
  const dismissed=page.waitForEvent('dialog').then(d=>d.dismiss());
  await file.setInputFiles({name:'arroz.md',mimeType:'text/markdown',buffer:Buffer.from('## Arroz\n\n1. Cocina el arroz')});
  await dismissed;
  assert.equal(await page.evaluate(()=>window.api.getMarkdown()),withBullet);
  const accepted=page.waitForEvent('dialog').then(d=>d.accept());
  await file.setInputFiles({name:'arroz.md',mimeType:'text/markdown',buffer:Buffer.from('## Arroz\r\n\r\n1. Cocina el arroz')});
  await accepted;
  await page.getByText('Archivo importado. Guarda la receta para conservarlo.').waitFor();
  assert.equal(await page.evaluate(()=>window.api.getMarkdown()),'## Arroz\n\n1. Cocina el arroz');
  assert.equal(await editor.locator('ol li').textContent(),'Cocina el arroz');
  await file.setInputFiles({name:'grande.md',mimeType:'text/markdown',buffer:Buffer.alloc(10_001,65)});
  await page.getByText(/límite de 10.000/).waitFor();
  assert.match(await page.evaluate(()=>window.api.getMarkdown()), /Arroz/);
});

