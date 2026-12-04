import fs from "node:fs";
import { bookmarkHistoryPath, compactLegacyBookmarkHistoryIndex } from "./bookmark-history-core.mjs";

const MiB = 1024 * 1024;
const limit = 100 * MiB;
const warnAt = 90 * MiB;

if (process.argv.includes("--compact") && compactLegacyBookmarkHistoryIndex()) {
  console.log("Migrated bookmark history to compact JSON without changing the data.");
}
const { size } = fs.statSync(bookmarkHistoryPath);
const label = `Bookmark history index: ${(size / MiB).toFixed(2)} MiB (${size} bytes)`;
if (size > limit) {
  console.error(`::error::${label} exceeds GitHub's 100 MiB limit. Split the index before committing it.`);
  process.exitCode = 1;
} else if (size >= warnAt) {
  console.warn(`::warning::${label} is approaching GitHub's 100 MiB limit. Plan to split the index.`);
} else {
  console.log(label);
}
