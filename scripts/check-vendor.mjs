// The browser libraries under vendor/ are plain files, so neither npm audit nor
// Dependabot looks at them. vendor/manifest.json says what each one is, and
// this script checks it:
//   node scripts/check-vendor.mjs               offline: files, hashes, NOTICE, integrity=
//   node scripts/check-vendor.mjs --advisories  also asks npm for known vulnerabilities
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(process.env.LINTAYA_VENDOR_ROOT || resolve(import.meta.dirname, ".."));
const read = file => readFileSync(join(root, file));
const manifest = JSON.parse(read("vendor/manifest.json"));
const html = read("Lintaya.html").toString("utf8");
const notice = read("NOTICE").toString("utf8");
const problems = [];

for (const file of readdirSync(join(root, "vendor"))) {
  if (file !== "manifest.json" && !manifest[file]) problems.push("vendor/" + file + " is not listed in vendor/manifest.json.");
}

for (const [file, entry] of Object.entries(manifest)) {
  let integrity;
  try {
    integrity = "sha384-" + createHash("sha384").update(read("vendor/" + file)).digest("base64");
  } catch {
    problems.push("vendor/" + file + " is listed in vendor/manifest.json but does not exist.");
    continue;
  }
  if (integrity !== entry.integrity) problems.push("vendor/" + file + " does not match its hash in vendor/manifest.json (now " + integrity + ").");
  if (!notice.includes(entry.notice + " " + entry.version + " ")) problems.push("NOTICE does not say " + entry.notice + " " + entry.version + ".");
  const tag = html.match(new RegExp('<script src="vendor/' + file.replaceAll(".", "\\.") + '(?:\\?[^"]*)?"[^>]*>'))?.[0];
  if (!tag?.includes('integrity="' + entry.integrity + '"')) problems.push("Lintaya.html does not load vendor/" + file + " with the integrity in vendor/manifest.json.");
}

async function fetchAdvisories() {
  const versions = {};
  for (const { package: name, version } of Object.values(manifest)) versions[name] = [version];
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch("https://registry.npmjs.org/-/npm/v1/security/advisories/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(versions),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      return await res.json();
    } catch (error) {
      // Not being able to ask is not the same as a clean answer.
      if (attempt === 3) throw new Error("Could not ask npm for advisories: " + error.message);
      await new Promise(done => setTimeout(done, attempt * 2000));
    }
  }
}

if (process.argv.includes("--advisories")) {
  try {
    for (const [name, advisories] of Object.entries(await fetchAdvisories())) {
      for (const { severity, title, url, vulnerable_versions: range } of advisories) {
        const line = name + " [" + severity + "] " + title + " (affects " + range + ") " + url;
        // Browser libraries handle untrusted content here, so moderate already counts.
        if (severity === "low" || severity === "info") console.warn("Warning: " + line);
        else problems.push(line);
      }
    }
  } catch (error) {
    problems.push(error.message);
  }
}

if (problems.length) {
  for (const problem of problems) console.error(problem);
  process.exit(1);
}
console.log("Vendored libraries: ok (" + Object.keys(manifest).length + " files)");
