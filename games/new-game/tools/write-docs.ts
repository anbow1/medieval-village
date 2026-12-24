import { writeFileSync } from 'node:fs';
import { DOCS } from './docs.ts';

// npm run docs: rewrites ../../docs/{BUILDINGS,ECONOMY,UNITS,RULES}.md from src/config.ts.
for (const doc of DOCS) {
  const outUrl = new URL(`../../../${doc.path}`, import.meta.url);
  writeFileSync(outUrl, doc.render());
  console.log(`wrote ${doc.path}`);
}
