import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const replaceOnce = (input, pattern, replacement) => {
  let matches = 0;
  const result = input.replace(pattern, () => {
    matches++;
    return replacement;
  });
  if (matches !== 1)
    throw new Error(`Expected one match for ${pattern}, got ${matches}`);
  return result;
};

const fonts = read("fonts.css").replace(
  /url\(([^)]+)\)/g,
  (_, name) =>
    `url(data:font/ttf;base64,${readFileSync(new URL(name, import.meta.url)).toString("base64")})`
);
let html = replaceOnce(
  read("index.html"),
  /<link rel="stylesheet" href="fonts.css"\s*\/?>/g,
  `<style>${fonts}</style>`
);
html = replaceOnce(
  html,
  /<link rel="stylesheet" href="shell.css"\s*\/?>/g,
  `<style>${read("shell.css")}</style>`
);
let script = replaceOnce(
  read("shell.js"),
  /import\s*\{\s*createDemoState\s*\}\s*from\s*['"]\.\/demo-data.js['"];?/g,
  read("demo-data.js").replace(/export const /g, "const ")
);
const pages = ["external", "projects", "drafts", "decks"];
const modules = pages.map((page) => {
  const source = replaceOnce(
    read(`${page}.js`),
    /export default function\s+mount\s*\(/g,
    `function mount_${page}(`
  );
  return `const page_${page} = (() => {\n${source}\nreturn mount_${page};\n})();`;
});
script = replaceOnce(
  script,
  /const modules = \{\};/g,
  `${modules.join("\n")}\nconst modules = {${pages.map((page) => `'${page}': page_${page}`).join(",")}};`
);
script = replaceOnce(
  script,
  /\/\* LOGO_SVG \*\//g,
  read("skill-loom-blue.svg").trim()
);
const fontLicenses = [
  "fraunces-OFL.txt",
  "ibmplexmono-OFL.txt",
  "instrumentsans-OFL.txt",
]
  .map((name) => `${name}\n\n${read(name)}`)
  .join("\n\n");
script = replaceOnce(
  script,
  /const fontLicenses = "";/g,
  `const fontLicenses = ${JSON.stringify(fontLicenses)};`
);
if (/^\s*(?:import|export)\s/m.test(script))
  throw new Error("Unbundled ES module dependency");
new Function(script);
html = replaceOnce(
  html,
  /<script type="module" src="shell.js"><\/script>/g,
  `<script type="module">\n${script.replace(/<\/script/gi, "<\\/script")}\n</script>`
);
if (/<link |<script[^>]+src=/.test(html)) throw new Error("Unbundled resource");
const output = new URL("skill-loom-preview.html", import.meta.url);
writeFileSync(output, html);
console.log(
  `${fileURLToPath(output)} (${Buffer.byteLength(html).toLocaleString()} bytes)`
);
