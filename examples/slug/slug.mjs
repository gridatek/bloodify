// Turn stdin into a URL slug: slug.mjs [--lower] < text
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const unknown = args.find((arg) => arg !== "--lower");

if (unknown !== undefined) {
  console.error(`slug: unknown option: ${unknown}`);
  process.exitCode = 2;
} else {
  const slug = readFileSync(0, "utf8")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  if (slug === "") {
    console.error("slug: empty result");
    process.exitCode = 1;
  } else {
    console.log(args.length > 0 ? slug.toLowerCase() : slug);
  }
}
