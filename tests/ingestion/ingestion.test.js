import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import test from 'node:test';
import { createCanvas } from '@napi-rs/canvas';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { acquireRegisteredSourceVersion } from '../../server/knowledge/ingestion/acquireRegisteredSource.js';
import { extractHtml } from '../../server/knowledge/ingestion/extractHtml.js';
import { extractPdf } from '../../server/knowledge/ingestion/extractPdf.js';

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

async function nativePdfFixture() {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const page = document.addPage([612, 792]);
  page.drawText('SVPCET Admissions 2026-27', { x: 50, y: 735, size: 20, font });
  page.drawText('Programme', { x: 50, y: 680, size: 12, font });
  page.drawText('Intake', { x: 300, y: 680, size: 12, font });
  page.drawText('Computer Science and Engineering', { x: 50, y: 655, size: 11, font });
  page.drawText('180', { x: 300, y: 655, size: 11, font });
  page.drawText('Mechanical Engineering', { x: 50, y: 630, size: 11, font });
  page.drawText('60', { x: 300, y: 630, size: 11, font });
  page.drawText('Admission is subject to the current official rules and document verification.', {
    x: 50, y: 570, size: 11, font
  });
  return Buffer.from(await document.save());
}

async function imageOnlyPdfFixture() {
  const canvas = createCanvas(900, 1200);
  const context = canvas.getContext('2d');
  context.fillStyle = 'white';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = 'black';
  context.font = '44px sans-serif';
  context.fillText('SCANNED SVPCET ADMISSION NOTICE', 50, 100);
  const document = await PDFDocument.create();
  const image = await document.embedPng(canvas.toBuffer('image/png'));
  const page = document.addPage([600, 800]);
  page.drawImage(image, { x: 0, y: 0, width: 600, height: 800 });
  return Buffer.from(await document.save());
}

test('HTML extraction removes navigation noise while retaining headings and table rows', () => {
  const extraction = extractHtml(Buffer.from(`<!doctype html>
    <html lang="en"><head><title>SVPCET Admissions</title></head><body>
      <nav>Home Admissions Placements Contact</nav>
      <main>
        <h1>First Year B.Tech Admissions 2026-27</h1>
        <p>Applicants must follow the current official admission procedure and submit the required documents.</p>
        <table><tr><th>Branch</th><th>Intake</th></tr><tr><td>Mechanical Engineering</td><td>60</td></tr></table>
      </main>
      <footer>Copyright and social links</footer>
    </body></html>`), { finalUrl: 'https://www.stvincentngp.edu.in/admissions' });

  assert.equal(extraction.status, 'succeeded');
  assert.equal(extraction.pages.length, 1);
  assert.match(extraction.pages[0].normalizedText, /First Year B\.Tech Admissions/);
  assert.match(extraction.pages[0].normalizedText, /Mechanical Engineering/);
  assert.doesNotMatch(extraction.pages[0].normalizedText, /Copyright|Placements Contact/);
  assert.equal(extraction.pages[0].headings[0].level, 1);
  assert.deepEqual(extraction.pages[0].tables[0].rows[1], ['Mechanical Engineering', '60']);
});

test('PDF extraction uses native positioned text first and retains page/table provenance', async () => {
  let ocrCalls = 0;
  const extraction = await extractPdf(await nativePdfFixture(), {
    weakPageMinimumCharacters: 40,
    weakPageMinimumWords: 5,
    ocrEngine: { async recognizeImage() { ocrCalls += 1; return { text: '', confidence: 0 }; } }
  });

  assert.equal(extraction.sourceKind, 'pdf');
  assert.equal(extraction.pages[0].pageNumber, 1);
  assert.equal(extraction.pages[0].extractionMethod, 'native');
  assert.match(extraction.pages[0].normalizedText, /SVPCET Admissions 2026-27/);
  assert.equal(ocrCalls, 0);
  assert.ok(extraction.pages[0].tables.some(({ rows }) => rows.flat().includes('Programme')));
});

test('image-only PDF pages invoke OCR fallback and are never silently omitted', async () => {
  let ocrCalls = 0;
  const ocrText = 'Scanned SVPCET admission notice for academic year 2026-27. Applicants should verify the official schedule before admission.';
  const extraction = await extractPdf(await imageOnlyPdfFixture(), {
    weakPageMinimumCharacters: 40,
    weakPageMinimumWords: 5,
    ocrEngine: {
      async recognizeImage(image) {
        ocrCalls += 1;
        assert.ok(image.length > 100);
        return { text: ocrText, confidence: 0.92 };
      }
    }
  });

  assert.equal(ocrCalls, 1);
  assert.equal(extraction.pages[0].extractionMethod, 'ocr');
  assert.equal(extraction.pages[0].ocrText, ocrText);
  assert.equal(extraction.pages[0].extractionStatus, 'succeeded');
  assert.equal(extraction.statistics.ocrPages, 1);
});

test('registered acquisition accepts exact content only and rejects silent source changes', async () => {
  const body = Buffer.from('<html><main><h1>Official admissions</h1></main></html>');
  const record = {
    final_url: 'https://www.stvincentngp.edu.in/admissions',
    content_hash_sha256: sha256(body),
    mime_type: 'text/html',
    authority_group: 'svpcet_official'
  };
  const fetchImpl = async () => new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/html', 'content-length': String(body.length) }
  });
  const acquired = await acquireRegisteredSourceVersion(record, { fetchImpl });
  assert.equal(acquired.ok, true);
  assert.equal(acquired.kind, 'html');

  const mismatch = await acquireRegisteredSourceVersion(
    { ...record, content_hash_sha256: '0'.repeat(64) },
    { fetchImpl }
  );
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.errorCode, 'registered_content_hash_mismatch');

  const replacement = await acquireRegisteredSourceVersion(
    { ...record, content_hash_sha256: '0'.repeat(64) },
    { fetchImpl, allowContentChange: true }
  );
  assert.equal(replacement.ok, true);
  assert.equal(replacement.replacementDetected, true);
  assert.equal(replacement.previousContentHash, '0'.repeat(64));
  assert.equal(replacement.contentHash, sha256(body));
});

test('Stage 5 schema stores extracted content without adding facts, chunks or embeddings', async () => {
  const migration = await fs.readFile(
    new URL('../../server/db/migrations/knowledge/007_extracted_content.sql', import.meta.url),
    'utf8'
  );
  assert.match(migration, /knowledge\.extracted_documents/);
  assert.match(migration, /knowledge\.extracted_pages/);
  assert.match(migration, /knowledge\.extracted_headings/);
  assert.match(migration, /knowledge\.extracted_tables/);
  assert.match(migration, /knowledge\.extraction_failures/);
  assert.match(migration, /only fully successful extracted documents can become active/);
  assert.doesNotMatch(migration, /CREATE TABLE[^;]*(?:embedding|rag_chunk|canonical_answer|verified_fact)/is);

  const atomicActivation = await fs.readFile(
    new URL('../../server/db/migrations/knowledge/008_atomic_source_activation.sql', import.meta.url),
    'utf8'
  );
  assert.match(atomicActivation, /UPDATE knowledge\.source_versions/);
  assert.match(atomicActivation, /UPDATE knowledge\.extracted_documents/);
  assert.match(atomicActivation, /only fully successful extracted documents can become active/);
});
