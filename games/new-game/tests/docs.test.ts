import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DOCS } from '../tools/docs.ts';

// Reference documents are generated directly from src/config.ts.
// This suite fails if config.ts changed without running `npm run docs`.
describe('auto-generated reference documents', () => {
  for (const doc of DOCS) {
    it(`${doc.path} matches src/config.ts`, () => {
      const onDisk = readFileSync(new URL(`../../../${doc.path}`, import.meta.url), 'utf8');
      expect(onDisk, `${doc.path} is out of date — run 'npm run docs'`).toBe(doc.render());
    });
  }
});
