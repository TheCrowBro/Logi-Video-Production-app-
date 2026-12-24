// Takes the comments out of the published copy's scripts and stylesheets (tools/stage-site.mjs --no-comments): about a
// quarter of what a first visit downloads. The repository's files are never touched. Line breaks stay, so a line number
// in an error is the repository's; so do comments that name somebody's licence, and the two marks around the
// organisation's part of styles.css, which a spec reads. vendor/ is left alone altogether.
// A file goes out without comments only if esbuild (it comes with Wrangler, in cloudflare/) prints the same program
// from it as from the original; otherwise it is published as it is, and named.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const KEPT = /^\/\*!|@license|copyright|©|\b(BSD|MIT|Apache)\b|^\/\* ---- (end )?org: /i;
const TOKEN = /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|[`{}/]|[^/"'`{}]+/y;
const REGEX = /\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\[\n])+\//y, TEMPLATE = /(?:\\[\s\S]|\$(?!\{)|[^`\\$])*(?:`|\$\{)/y;
// Where a slash begins a regular expression and is not a division: after an operator (but ++ and --), or a word like return.
const opens = before => !/([\w$)\]}'"`]|\+\+|--)\s*$/.test(before) || /(^|[^\w$.])(return|typeof|case|in|of|delete|void|throw|new|else|do|await|yield|instanceof)\s*$/.test(before);

export function strip(text, css = false) {
  let out = '', i = 0; const braces = []; // braces: how many are open inside each ${…} of a template
  const take = re => { re.lastIndex = i; const m = re.exec(text); if (!m) throw new Error('cannot be read at character ' + i); i = re.lastIndex; return m[0]; };
  while (i < text.length) {
    const t = css && text.startsWith('//', i) ? text[i++] : take(TOKEN); // (// is no comment in a stylesheet)
    if (/^\/[*/]/.test(t)) {
      if (KEPT.test(t)) { out += t; continue; }
      const lines = t.replace(/[^\n]/g, '');
      out = out.replace(/[ \t]+$/, '') + (lines || (/^\s?$/.test(text[i] || '') || /(^|\n)$/.test(out) ? '' : ' ')); // (a space where it held two words apart)
    } else if (css) out += t;
    else if (t === '/' && opens(out.slice(-200))) { i--; out += take(REGEX); }
    else if (t === '`' || (t === '}' && braces[braces.length - 1] === 0)) {
      if (t === '}') braces.pop();
      const part = take(TEMPLATE); out += t + part; if (part.endsWith('{')) braces.push(0);
    } else { if (braces.length && t === '{') braces[braces.length - 1]++; else if (braces.length && t === '}') braces[braces.length - 1]--; out += t; }
  }
  return out;
}

// Every script and stylesheet of the published folder `dir`, vendor/ apart. → { done, left: the files published as they are }
export function stripSite(dir) {
  const cloudflare = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../cloudflare');
  let esbuild; try { esbuild = createRequire(cloudflare + '/package.json')('esbuild'); } catch { throw new Error('esbuild is not there: run "npm ci" in cloudflare/ first'); }
  const walk = d => readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  const left = []; let done = 0;
  for (const f of [...walk(path.join(dir, 'js')), path.join(dir, 'styles.css'), path.join(dir, 'sw.js')].filter(f => /\.(js|css)$/.test(f))) {
    const css = f.endsWith('.css'), text = readFileSync(f, 'utf8');
    const program = t => esbuild.transformSync(t, { loader: css ? 'css' : 'js', minifyWhitespace: true, legalComments: 'none', charset: 'utf8', target: 'esnext', logLevel: 'silent' }).code;
    try {
      const less = strip(text, css);
      if (program(less) !== program(text) || less.split('\n').length !== text.split('\n').length) throw new Error('not the same program');
      writeFileSync(f, less); done++;
    } catch (e) { left.push(`${path.relative(dir, f).split(path.sep).join('/')} (${String(e.message).split('\n')[0]})`); }
  }
  return { done, left };
}
