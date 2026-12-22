import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { canonicalCurationUrl } from "./curation-policy.mjs";

// Stored as a manifest plus item shards: one file would cross GitHub's 100 MiB
// per-file limit. Items are assigned by URL hash, so shards stay evenly sized.
export const bookmarkHistoryPath = path.resolve("data/bookmark-history");
export const legacyBookmarkHistoryPath = path.resolve("data/bookmark-history-index.json");
const manifestName = "manifest.json";
const nextPath = `${bookmarkHistoryPath}.tmp`;
const previousPath = `${bookmarkHistoryPath}.old`;
const shardNames = Array.from({ length: 16 }, (_, index) => `items-${index.toString(16)}.json`);

function emptyIndex() {
  return { version: 1, generatedAt: null, sourceCount: 0, itemCount: 0, sources: {}, items: [] };
}

export function normalizeHistoryUrl(value) {
  const normalized = canonicalCurationUrl(value);
  return /^https?:\/\//i.test(normalized) ? normalized : "";
}

export function historyId(url) {
  return `history-${crypto.createHash("sha1").update(url).digest("hex").slice(0, 20)}`;
}

function compareHistoryItems(a, b) {
  return String(b.modifiedAt || b.publishedAt || "").localeCompare(String(a.modifiedAt || a.publishedAt || "")) || a.url.localeCompare(b.url);
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

// The previous directory is only used when a write was interrupted mid-swap.
function storedDirectory() {
  return [bookmarkHistoryPath, previousPath].find((directory) => fs.existsSync(directory)) || null;
}

// Unreadable data throws on purpose: returning an empty index here would let the
// next write replace the whole history with nothing.
export function readBookmarkHistoryIndex() {
  const directory = storedDirectory();
  if (!directory) {
    if (!fs.existsSync(legacyBookmarkHistoryPath)) return emptyIndex();
    const legacy = readJson(legacyBookmarkHistoryPath);
    return { ...emptyIndex(), ...legacy, sources: legacy.sources || {}, items: Array.isArray(legacy.items) ? legacy.items : [] };
  }
  const { shards, ...meta } = readJson(path.join(directory, manifestName));
  const items = shards.flatMap((name) => readJson(path.join(directory, name))).sort(compareHistoryItems);
  return { ...emptyIndex(), ...meta, sources: meta.sources || {}, items };
}

export function writeBookmarkHistoryIndex(index) {
  const items = Array.from(new Map((index.items || [])
    .map((item) => ({ ...item, url: normalizeHistoryUrl(item.url) }))
    .filter((item) => item.url)
    .map((item) => [item.url, item])).values())
    .sort(compareHistoryItems);
  const payload = {
    version: 1,
    generatedAt: new Date().toISOString(),
    sourceCount: Object.keys(index.sources || {}).length,
    itemCount: items.length,
    sources: index.sources || {},
    items,
  };
  writeShards(payload);
  return payload;
}

// Build a complete copy beside the live one, then swap, so an interrupted run
// (the indexer has a timeout) never leaves a mix of old and new shards.
function writeShards({ items, ...meta }) {
  const buckets = new Map(shardNames.map((name) => [name, []]));
  for (const item of items) {
    const digit = crypto.createHash("sha1").update(String(item.url)).digest("hex")[0];
    buckets.get(`items-${digit}.json`).push(item);
  }
  if (!fs.existsSync(bookmarkHistoryPath) && fs.existsSync(previousPath)) fs.renameSync(previousPath, bookmarkHistoryPath);
  fs.rmSync(nextPath, { recursive: true, force: true });
  fs.mkdirSync(nextPath, { recursive: true });
  for (const [name, bucket] of buckets) {
    fs.writeFileSync(path.join(nextPath, name), `${JSON.stringify(bucket)}\n`);
  }
  fs.writeFileSync(path.join(nextPath, manifestName), `${JSON.stringify({ ...meta, shards: shardNames })}\n`);
  fs.rmSync(previousPath, { recursive: true, force: true });
  if (fs.existsSync(bookmarkHistoryPath)) fs.renameSync(bookmarkHistoryPath, previousPath);
  fs.renameSync(nextPath, bookmarkHistoryPath);
  fs.rmSync(previousPath, { recursive: true, force: true });
  fs.rmSync(legacyBookmarkHistoryPath, { force: true });
}

// Split a checked-in single-file index. Do not normalize, deduplicate or change metadata.
export function migrateLegacyBookmarkHistoryIndex() {
  if (!fs.existsSync(legacyBookmarkHistoryPath)) return false;
  if (storedDirectory()) {
    throw new Error("Both the single-file and the split bookmark history exist. Keep the newer one and remove the other.");
  }
  writeShards(readBookmarkHistoryIndex());
  return true;
}
