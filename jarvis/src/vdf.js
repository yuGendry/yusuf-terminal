// Minimal parser for Valve's KeyValues text format (.vdf / .acf files).
// Handles quoted and unquoted tokens, nested blocks, escapes and // comments.

function tokenize(text) {
  const tokens = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n') { i++; continue; }
    if (c === '/' && text[i + 1] === '/') {
      while (i < n && text[i] !== '\n') i++;
      continue;
    }
    if (c === '{' || c === '}') { tokens.push(c); i++; continue; }
    if (c === '"') {
      i++;
      let s = '';
      while (i < n && text[i] !== '"') {
        if (text[i] === '\\' && i + 1 < n) {
          const e = text[i + 1];
          s += e === 'n' ? '\n' : e === 't' ? '\t' : e;
          i += 2;
        } else {
          s += text[i++];
        }
      }
      i++; // closing quote
      tokens.push({ s });
      continue;
    }
    // unquoted token
    let s = '';
    while (i < n && !/[\s{}"]/.test(text[i])) s += text[i++];
    // conditional like [$WIN32] - skip
    if (s.startsWith('[') && s.endsWith(']')) continue;
    tokens.push({ s });
  }
  return tokens;
}

function parse(text) {
  const tokens = tokenize(String(text || ''));
  let pos = 0;
  function block() {
    const obj = {};
    while (pos < tokens.length) {
      const t = tokens[pos];
      if (t === '}') { pos++; return obj; }
      if (t === '{') { pos++; continue; } // malformed, skip
      const key = t.s;
      pos++;
      const v = tokens[pos];
      if (v === '{') {
        pos++;
        const child = block();
        obj[key] = obj[key] && typeof obj[key] === 'object' ? Object.assign(obj[key], child) : child;
      } else if (v && v !== '}') {
        obj[key] = v.s;
        pos++;
      }
    }
    return obj;
  }
  return block();
}

// Case-insensitive property lookup (Valve files are inconsistent: "apps" vs "Apps").
function get(obj, ...path) {
  let cur = obj;
  for (const key of path) {
    if (!cur || typeof cur !== 'object') return undefined;
    if (key in cur) { cur = cur[key]; continue; }
    const lower = String(key).toLowerCase();
    const found = Object.keys(cur).find((k) => k.toLowerCase() === lower);
    cur = found === undefined ? undefined : cur[found];
  }
  return cur;
}

module.exports = { parse, get };
