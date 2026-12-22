import fs from "node:fs";
import path from "node:path";
import { bookmarkHistoryPath, legacyBookmarkHistoryPath, migrateLegacyBookmarkHistoryIndex } from "./bookmark-history-core.mjs";

const MiB = 1024 * 1024;
const limit = 100 * MiB;
const warnAt = 40 * MiB;

if (process.argv.includes("--migrate") && migrateLegacyBookmarkHistoryIndex()) {
  console.log("Split the single-file bookmark history into shards without changing the data.");
}
const fail = (message) => {
  console.error(`::error::${message}`);
  process.exitCode = 1;
};
const readJson = (file) => JSON.parse(fs.readFileSync(path.join(bookmarkHistoryPath, file), "utf8"));

if (fs.existsSync(legacyBookmarkHistoryPath)) {
  fail("The single-file bookmark history is still present. Run this script with --migrate.");
} else {
  const manifest = readJson("manifest.json");
  const files = ["manifest.json", ...manifest.shards];
  let largest = { file: "", size: 0 };
  let total = 0;
  for (const file of files) {
    const { size } = fs.statSync(path.join(bookmarkHistoryPath, file));
    total += size;
    if (size > largest.size) largest = { file, size };
    const label = `Bookmark history ${file}: ${(size / MiB).toFixed(2)} MiB (${size} bytes)`;
    if (size > limit) fail(`${label} exceeds GitHub's 100 MiB limit. Add more shards before committing it.`);
    else if (size >= warnAt) console.warn(`::warning::${label} is getting large. Plan to add more shards.`);
  }
  const count = manifest.shards.reduce((sum, file) => sum + readJson(file).length, 0);
  if (count !== manifest.itemCount) fail(`Bookmark history shards hold ${count} items, manifest says ${manifest.itemCount}.`);
  console.log(`Bookmark history: ${count} items, ${(total / MiB).toFixed(2)} MiB in ${files.length} files, largest ${largest.file} ${(largest.size / MiB).toFixed(2)} MiB.`);
}
