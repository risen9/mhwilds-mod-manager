import DOMPurify from "dompurify";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const safeUrl = (u: string) => (/^https?:\/\//i.test(u.trim()) ? u.trim() : "#");

/** Convert Nexus-style BBCode to sanitized HTML. */
export function bbcodeToHtml(src: string): string {
  // Nexus descriptions mix BBCode with literal <br /> tags.
  let s = esc(src.replace(/<br\s*\/?>/gi, "\n").replace(/\r/g, ""));
  const rules: [RegExp, string | ((...m: string[]) => string)][] = [
    [/\[b\]([\s\S]*?)\[\/b\]/gi, "<strong>$1</strong>"],
    [/\[i\]([\s\S]*?)\[\/i\]/gi, "<em>$1</em>"],
    [/\[u\]([\s\S]*?)\[\/u\]/gi, "<u>$1</u>"],
    [/\[s\]([\s\S]*?)\[\/s\]/gi, "<s>$1</s>"],
    [/\[center\]([\s\S]*?)\[\/center\]/gi, '<div style="text-align:center">$1</div>'],
    [/\[right\]([\s\S]*?)\[\/right\]/gi, '<div style="text-align:right">$1</div>'],
    [/\[heading\]([\s\S]*?)\[\/heading\]/gi, "<h2>$1</h2>"],
    [/\[line\]/gi, "<hr/>"],
    [/\[quote(?:=[^\]]*)?\]([\s\S]*?)\[\/quote\]/gi, "<blockquote>$1</blockquote>"],
    [/\[code\]([\s\S]*?)\[\/code\]/gi, "<pre>$1</pre>"],
    [/\[spoiler\]([\s\S]*?)\[\/spoiler\]/gi, "<details><summary>Spoiler</summary>$1</details>"],
    [/\[img(?:=[^\]]*)?\]([\s\S]*?)\[\/img\]/gi, (_m, u) => `<img src="${safeUrl(u)}" loading="lazy"/>`],
    [/\[url=([^\]]+)\]([\s\S]*?)\[\/url\]/gi, (_m, u, t) => `<a href="${safeUrl(u)}">${t}</a>`],
    [/\[url\]([\s\S]*?)\[\/url\]/gi, (_m, u) => `<a href="${safeUrl(u)}">${u}</a>`],
    [/\[youtube\]([\w-]+)\[\/youtube\]/gi, '<a href="https://www.youtube.com/watch?v=$1">YouTube video</a>'],
    [/\[size=(\d)\]([\s\S]*?)\[\/size\]/gi, (_m, n, t) => `<span style="font-size:${[0.75, 0.85, 1, 1.15, 1.35, 1.6, 2][+n - 1] ?? 1}em">${t}</span>`],
    [/\[color=(#[0-9a-f]{3,8}|[a-z]+)\]([\s\S]*?)\[\/color\]/gi, '<span style="color:$1">$2</span>'],
    [/\[font=[^\]]*\]([\s\S]*?)\[\/font\]/gi, "$1"],
    [/\[list=1\]([\s\S]*?)\[\/list\]/gi, (_m, b) => `<ol>${listItems(b)}</ol>`],
    [/\[list\]([\s\S]*?)\[\/list\]/gi, (_m, b) => `<ul>${listItems(b)}</ul>`],
  ];
  // Apply repeatedly so nested tags resolve.
  for (let pass = 0; pass < 4; pass++) {
    const before = s;
    for (const [re, rep] of rules) s = s.replace(re, rep as never);
    if (s === before) break;
  }
  s = s.replace(/\n/g, "<br/>");
  return DOMPurify.sanitize(s, { ADD_ATTR: ["loading"] });
}

function listItems(body: string): string {
  return body
    .split(/\[\*\]/)
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => `<li>${x.replace(/^\n+|\n+$/g, "")}</li>`)
    .join("");
}
