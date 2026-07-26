// build/build.mjs — bundler for the Perchance Hero Chat fork.
//
// Reconstructed from docs/architecture.md and the committed bundle format.
// Does three things (architecture.md §Build):
//   1. Reads src/manifest.json for the module list and order.
//   2. For each module, strips `import` statements (single- and multi-line)
//      and the leading `export` keyword, and drops `export { ... }`
//      re-export blocks entirely — everything runs in one shared IIFE scope.
//   3. Wraps all modules in a single IIFE and appends it as a <script> block
//      to the upstream vendored perchance_2.txt (the panel bundle). The top
//      DSL file perchance_1.txt is passed through byte-for-byte.
//
// Outputs:
//   build/perchance_1.txt  (passthrough of vendored top DSL)
//   build/perchance_2.txt  (vendored panel + appended module bundle)
//
// Exported `build()` is exercised by test/build.test.mjs.

import { readFile, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(HERE);

const VENDOR_DIR = join(ROOT, 'vendor/perchance-ai-character-chat');
const SRC_DIR = join(ROOT, 'src');
const OUT_DIR = join(ROOT, 'build');

/**
 * Strip ESM import/export syntax from a module's source so it can live in a
 * shared flat scope. Line-oriented so multi-line `import {…}` / `export {…}`
 * statements are handled without a real parser.
 *
 *   - `import … from '…';`  → removed (single or multi-line)
 *   - `import '…';`         → removed (side-effect import)
 *   - `export { a, b };`    → removed (re-export block, single or multi-line)
 *   - `export function f`   → `function f`   (keyword only, decl kept)
 *   - `export const X`      → `const X`
 *   - `export default …`    → `…`
 *
 * Only leading-of-line keywords are touched, so the words "import"/"export"
 * appearing inside code or strings are left alone.
 */
function stripEsm(source) {
  const out = [];
  const lines = source.split('\n');
  let skipping = false; // inside a multi-line import/export-block statement

  for (const line of lines) {
    if (skipping) {
      // Consume until the statement terminates with a semicolon.
      if (line.includes(';')) skipping = false;
      continue;
    }

    const trimmed = line.trimStart();

    // import … (side-effect or named, single or multi-line)
    if (/^import\b/.test(trimmed)) {
      if (!line.includes(';')) skipping = true;
      continue;
    }

    // export { … }  re-export block (no declaration follows the brace)
    if (/^export\s*\{/.test(trimmed)) {
      if (!line.includes(';')) skipping = true;
      continue;
    }

    // export <decl> — strip only the keyword, keep the declaration.
    if (/^export\b/.test(trimmed)) {
      out.push(line.replace(/^(\s*)export\s+(default\s+)?/, '$1'));
      continue;
    }

    out.push(line);
  }

  return out.join('\n');
}

const RULE = '─'.repeat(58); // ── box-drawing rule, matches committed bundle

async function buildModuleBundle(modules) {
  const parts = [];
  for (const mod of modules) {
    const src = await readFile(join(SRC_DIR, mod), 'utf8');
    parts.push(
      `\n  /* ${RULE}\n     module: ${mod}\n     ${RULE} */\n` +
      stripEsm(src).replace(/\s+$/, '') + '\n'
    );
  }

  return [
    '<!--',
    '  ==========================================================',
    '  Perchance Redesign Project — appended by build/build.mjs',
    '  ==========================================================',
    '  This block is assembled from src/ modules listed in',
    '  src/manifest.json. Do not edit by hand — edit source and',
    '  re-run the build.',
    '-->',
    '<script>',
    '(function (NS) {',
    "  'use strict';",
    `  NS.__meta = { modules: ${modules.length} };`,
    parts.join(''),
    '})(window.__perchance_fork__ = window.__perchance_fork__ || {});',
    '</script>',
    '',
  ].join('\n');
}

function scaffoldSentinel() {
  return [
    '<!--',
    '  Perchance Redesign Project — appended by build/build.mjs',
    '  project scaffold: no modules listed in src/manifest.json yet.',
    '-->',
    '',
  ].join('\n');
}

/**
 * Write `content` to `path` only if it differs from what's on disk.
 * Returns { path, bytes, changed }.
 */
async function writeIfChanged(path, content) {
  let existing = null;
  try { existing = await readFile(path, 'utf8'); } catch { /* new file */ }
  const changed = existing !== content;
  if (changed) await writeFile(path, content, 'utf8');
  return { path, bytes: Buffer.byteLength(content, 'utf8'), changed };
}

export async function build() {
  const manifest = JSON.parse(await readFile(join(SRC_DIR, 'manifest.json'), 'utf8'));
  const modules = Array.isArray(manifest.modules) ? manifest.modules : [];

  // ---- Top DSL: passthrough ----
  const topVendored = await readFile(join(VENDOR_DIR, 'perchance_1.txt'), 'utf8');
  const top = await writeIfChanged(join(OUT_DIR, 'perchance_1.txt'), topVendored);

  // ---- Panel: vendored source + appended module bundle ----
  const panelVendored = await readFile(join(VENDOR_DIR, 'perchance_2.txt'), 'utf8');
  const append = modules.length
    ? await buildModuleBundle(modules)
    : scaffoldSentinel();
  const panelContent = panelVendored.trimEnd() + '\n\n' + append;
  const panel = await writeIfChanged(join(OUT_DIR, 'perchance_2.txt'), panelContent);

  return { top, panel, moduleCount: modules.length };
}

// Run directly: node build/build.mjs  (add --check to report without asserting)
if (import.meta.url === `file://${process.argv[1]}` ||
    fileURLToPath(import.meta.url) === process.argv[1]) {
  build().then((r) => {
    console.log(`[build] modules: ${r.moduleCount}`);
    console.log(`[build] ${r.top.path}  (${r.top.bytes} bytes, ${r.top.changed ? 'updated' : 'unchanged'})`);
    console.log(`[build] ${r.panel.path}  (${r.panel.bytes} bytes, ${r.panel.changed ? 'updated' : 'unchanged'})`);
  }).catch((e) => {
    console.error('[build] failed:', e);
    process.exit(1);
  });
}
