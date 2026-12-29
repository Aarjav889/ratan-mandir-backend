/**
 * Dependency-free allow-list HTML sanitizer for journal post bodies.
 * Allowed: h2 h3 p strong em b i ul ol li br a(href http/https/mailto) div.note
 * Everything else is unwrapped (tag removed, text kept); dangerous elements are removed with their content.
 * Attributes are dropped except a[href] (+ rel) and div[class="note"].
 */

const ALLOWED = new Set(["h2", "h3", "p", "strong", "em", "b", "i", "ul", "ol", "li", "br", "a", "div"]);
const VOID = new Set(["br"]);
// Removed together with everything inside them.
const DROP_WITH_CONTENT = new Set([
  "script", "style", "iframe", "object", "embed", "noscript", "textarea", "title", "template",
  "svg", "math", "head", "frameset", "applet", "select", "option", "button",
]);

const TAG_RE = /^<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/;
const ATTR_RE = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function escapeText(s: string): string {
  return s.replace(/&(?!(?:[a-zA-Z][a-zA-Z0-9]{1,31}|#\d{1,7}|#[xX][0-9a-fA-F]{1,6});)/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeAttr(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-fA-F]+);?/g, (_, h) => String.fromCodePoint(Math.min(parseInt(h, 16), 0x10ffff)))
    .replace(/&#(\d+);?/g, (_, d) => String.fromCodePoint(Math.min(parseInt(d, 10), 0x10ffff)))
    .replace(/&colon;/gi, ":")
    .replace(/&tab;/gi, "\t")
    .replace(/&newline;/gi, "\n")
    .replace(/&amp;/gi, "&");
}

function safeHref(raw: string): string | null {
  // Decode entities and remove control chars/whitespace so "java\tscript:" tricks don't pass.
  const v = decodeEntities(raw).replace(/[\u0000-\u0020\u007f-\u009f\u200b-\u200f\u2028\u2029\ufeff]/g, "");
  if (!/^(https?:\/\/|mailto:)/i.test(v)) return null;
  return v;
}

function parseAttrs(src: string): Record<string, string> {
  const out: Record<string, string> = {};
  let m: RegExpExecArray | null;
  ATTR_RE.lastIndex = 0;
  while ((m = ATTR_RE.exec(src))) {
    const name = m[1].toLowerCase();
    if (!(name in out)) out[name] = m[2] ?? m[3] ?? m[4] ?? "";
  }
  return out;
}

export function sanitizeJournalHtml(input: string): string {
  let html = String(input ?? "").replace(/\u0000/g, "").replace(/<!--[\s\S]*?(?:-->|$)/g, "");
  html = html.replace(/<![^>]*>|<\?[^>]*>/g, "");
  let out = "";
  const stack: string[] = []; // open allowed tags that were emitted
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt === -1) {
      out += escapeText(html.slice(i));
      break;
    }
    out += escapeText(html.slice(i, lt));
    const m = TAG_RE.exec(html.slice(lt));
    if (!m) {
      out += "&lt;"; // stray "<"
      i = lt + 1;
      continue;
    }
    i = lt + m[0].length;
    const closing = m[1] === "/";
    const name = m[2].toLowerCase();
    if (!closing && DROP_WITH_CONTENT.has(name)) {
      const end = html.slice(i).search(new RegExp(`</${name}[\\s/>]`, "i"));
      if (end === -1) {
        i = html.length;
      } else {
        const close = TAG_RE.exec(html.slice(i + end));
        i = i + end + (close ? close[0].length : 0);
      }
      continue;
    }
    if (!ALLOWED.has(name)) continue; // unwrap
    if (closing) {
      if (VOID.has(name)) continue;
      const idx = stack.lastIndexOf(name);
      if (idx === -1) continue;
      while (stack.length > idx) out += `</${stack.pop()}>`;
      continue;
    }
    const attrs = parseAttrs(m[3]);
    if (name === "br") {
      out += "<br>";
    } else if (name === "a") {
      const href = attrs.href !== undefined ? safeHref(attrs.href) : null;
      if (!href) continue; // unwrap links without a safe href
      out += `<a href="${escapeAttr(href)}" rel="noopener noreferrer">`;
      stack.push("a");
    } else if (name === "div") {
      const classes = (attrs.class ?? "").trim().split(/\s+/);
      if (classes.length !== 1 || classes[0] !== "note") continue; // plain divs are unwrapped
      out += '<div class="note">';
      stack.push("div");
    } else {
      out += `<${name}>`;
      stack.push(name);
    }
  }
  while (stack.length) out += `</${stack.pop()}>`;
  return out.trim();
}
