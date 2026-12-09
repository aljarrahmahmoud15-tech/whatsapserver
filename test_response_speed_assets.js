// Guardrail: response-speed work must stay in place — local fonts (no third-party
// font round trips), a parallel panel bootstrap, and long-lived origin connections.
const fs = require("fs");
const path = require("path");
const failures = [];
const check = (ok, label) => { if (!ok) failures.push(label); };

for (const page of ["captain.html", "join.html", "support.html"]) {
  const html = fs.readFileSync(path.join(__dirname, "public", page), "utf8");
  check(!/fonts\.googleapis\.com|fonts\.gstatic\.com/.test(html), `${page} loads no Google Fonts`);
  check(/<link rel="stylesheet" href="\/fonts\/cairo.css">/.test(html), `${page} uses the local Cairo stylesheet`);
  check(/<link rel="preload" href="\/fonts\/cairo-arabic\.woff2"/.test(html), `${page} preloads the Arabic font`);
}

for (const font of ["cairo.css", "cairo-arabic.woff2", "cairo-latin.woff2"]) {
  const file = path.join(__dirname, "public", "fonts", font);
  check(fs.existsSync(file) && fs.statSync(file).size > 500, `local font asset ${font} exists`);
}
const fontCss = fs.readFileSync(path.join(__dirname, "public", "fonts", "cairo.css"), "utf8");
check(/font-family: 'Cairo'/.test(fontCss) && /font-weight: 200 1000/.test(fontCss), "Cairo variable font faces are declared");
check(!/https?:\/\//.test(fontCss), "font stylesheet has no external references");

const page = fs.readFileSync(path.join(__dirname, "public", "admin-v26.html"), "utf8");
check(/async function loadBootstrap\(prefetched\)/.test(page), "panel bootstrap accepts a prefetched summary");
check(/const prefetched=\(async\(\)=>\{const r=await fetch\('\/api\/admin\/v27\/bootstrap'/.test(page), "panel starts the summary request before awaiting identity");
check(/await loadBootstrap\(prefetched\)/.test(page), "panel reuses the prefetched summary");

const server = fs.readFileSync(path.join(__dirname, "server.js"), "utf8");
check(/httpServer\.keepAliveTimeout = 65000;/.test(server), "origin keep-alive is 65s");
check(/httpServer\.headersTimeout = 66000;/.test(server), "headers timeout exceeds keep-alive");
check(/\[\\\\\/\]public\[\\\\\/\]fonts\[\\\\\/\]\.\*\\\.css\$/i.test(server), "font stylesheet caching rule exists");

if (failures.length) {
  console.error("FAIL:", failures.join(" | "));
  process.exit(1);
}
console.log("PASS: response-speed assets and settings");
