import { archiveCinemaUpdates, archiveKoreanCodeUpdates, archiveUpdates, readCinemaArchive, readKoreanCodeArchive, readUpdateArchive } from "./update-archive.mjs";
import { getLatestCinemaUpdates } from "./cinema-core.mjs";
import { getLatestKoreanCodeUpdates } from "./korean-code-core.mjs";
import { getLatestUpdates } from "./updates-core.mjs";
import { starts } from "./history-coverage.mjs";
import { curationTitleKey } from "./curation-policy.mjs";
import { isExcludedSourceUrl, isRejectedCinemaItem } from "./source-link-policy.mjs";
import { identityKeySet, referenceIdentityKeys } from "./reference-identity.mjs";
import { dailyResearchItemTarget, kstDateKeyToIso, todayKstKey } from "./research-policy.mjs";

try {
  process.loadEnvFile(".env.local");
} catch {
  // Vercel injects the Blob token in deployed environments.
}

function dateRange(startKey, endKey) {
  const dates = [];
  const cursor = new Date(`${startKey}T00:00:00Z`);
  const end = new Date(`${endKey}T00:00:00Z`);
  while (cursor <= end) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

function firstDate(archive, fallback) {
  const dates = [...(archive.dates || [])].sort();
  return dates[0] || fallback;
}

function countItemsByDate(archive) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const counts = new Map();
  for (const item of archive.items || []) {
    const date = new Date(item.date || item.archivedAt);
    if (Number.isNaN(date.getTime())) continue;
    const key = formatter.format(date);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return counts;
}

const normalizedText = value => (value || "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

async function fillMissingDates({ name, readArchive, fetchItems, archiveItems, startKey, target }) {
  const before = await readArchive();
  const allDates = dateRange(startKey, todayKstKey());
  const counts = countItemsByDate(before);
  const force = process.env.FORCE_BACKFILL === "1";
  const onlyMissingDates = process.env.ONLY_MISSING_DATES === "1";
  const underfilled = allDates
    .map((date) => ({
      date,
      existing: force ? 0 : (counts.get(date) || 0),
    }))
    .filter((entry) => !onlyMissingDates || entry.existing === 0)
    .map((entry) => ({ ...entry, missing: target - entry.existing }))
    .filter((entry) => entry.missing > 0);

  if (!underfilled.length) {
    return {
      name,
      startKey,
      target,
      complete: true,
      attemptedDates: 0,
      datesFilled: 0,
      filledDates: [],
      remaining: [],
      archiveBefore: { items: before.itemCount, dates: before.dateCount },
      archiveAfter: { items: before.itemCount, dates: before.dateCount, dateKeys: before.dates },
    };
  }

  const totalMissing = underfilled.reduce((sum, entry) => sum + entry.missing, 0);
  const latest = await fetchItems({
    limit: Math.max(target, totalMissing),
    excludeItems: before.items || [],
  }).catch(error => {
    if (name !== "koreanCode" || process.env.FULL_HISTORY !== "1") throw error;
    console.warn("::warning::Korean Code primary backfill unavailable; reserve will run.");
    return {items: []};
  });
  const candidates = latest.items || [];
  const rejected = {};
  const reject = reason => { rejected[reason] = (rejected[reason] || 0) + 1; };
  // Everything already published in ANY tab is off limits (URL variants and
  // same original title included), so a backfill can never create duplicates.
  const allTabs = await Promise.all([readUpdateArchive(), readKoreanCodeArchive(), readCinemaArchive()]);
  const usedUrls = identityKeySet(allTabs.flatMap((archive) => archive.items || []));
  const titles = new Set(before.items.map(curationTitleKey).filter(Boolean));
  let cursor = 0;
  let archivedTotal = 0;
  for (const { date, missing } of underfilled) {
    const items = [];
    while (items.length < missing && cursor < candidates.length) {
      const candidate = candidates[cursor];
      cursor += 1;
      const candidateKeys = candidate?.url ? referenceIdentityKeys(candidate) : [];
      if (!candidateKeys.length || candidateKeys.some((key) => usedUrls.has(key))) { reject("duplicateOrMissingUrl"); continue; }
      if (process.env.FULL_HISTORY === "1" && (
        /이 글은 .*영역에서|원문 제목의 구체적 대상|에서 스크랩한 .*관련 기사/.test(candidate.summaryKo)
        || normalizedText(candidate.titleKo) === normalizedText(candidate.summaryKo) || (candidate.summaryKo || "").trim().length < 35
      )) { reject("summaryQuality"); continue; }
      const title = curationTitleKey(candidate);
      if (title && titles.has(title)) { reject("duplicateTitle"); continue; }
      if (!candidate.titleKo?.trim() || !candidate.summaryKo?.trim()) { reject("missingText"); continue; }
      if (isExcludedSourceUrl(candidate.url) || (name === "cinema" && isRejectedCinemaItem(candidate))) {
        reject("sourcePolicy"); continue;
      }
      if (title) titles.add(title);
      candidateKeys.forEach((key) => usedUrls.add(key));
      items.push(date < todayKstKey()
        ? { ...candidate, backfilledAt: new Date().toISOString(), backfillFor: date }
        : candidate);
    }
    if (!items.length) continue;
    archivedTotal += items.length;
    await archiveItems(items, {
      collectionDate: kstDateKeyToIso(date),
      maxItemsPerSnapshot: target,
      mergeExistingSnapshot: !force,
      useCollectionDate: true,
    });
  }

  const after = await readArchive();
  const afterCounts = countItemsByDate(after);
  const filledDates = underfilled
    .filter(({ date }) => (afterCounts.get(date) || 0) >= target)
    .map(({ date }) => date);
  const remaining = allDates
    .map((date) => ({ date, count: afterCounts.get(date) || 0 }))
    .filter(({ count }) => onlyMissingDates ? count === 0 : count < target)
    .map(({ date, count }) => ({ date, count, missing: target - count }));
  return {
    name,
    startKey,
    target,
    forced: force,
    onlyMissingDates,
    complete: onlyMissingDates
      ? remaining.every(({ count }) => count > 0)
      : remaining.length === 0,
    attemptedDates: underfilled.length,
    datesFilled: filledDates.length,
    requestedItems: totalMissing,
    filledDates,
    remaining,
    fetchedItems: candidates.length,
    rejected,
    archivedTotal,
    archiveBefore: { items: before.itemCount, dates: before.dateCount },
    archiveAfter: { items: after.itemCount, dates: after.dateCount, dateKeys: after.dates },
  };
}

const target = Number(process.env.DAILY_RESEARCH_TARGET || dailyResearchItemTarget);
const selectedTabs = new Set((process.env.BACKFILL_TABS || "updates,koreanCode,cinema")
  .split(",")
  .map((tab) => tab.trim())
  .filter(Boolean));
const updatesBefore = await readUpdateArchive();
const koreanBefore = await readKoreanCodeArchive();
const cinemaBefore = await readCinemaArchive();
const fallbackStart = todayKstKey();

const startKey = process.env.FULL_HISTORY === "1" ? starts["korean-code"] : process.env.BACKFILL_START_DATE
  || [firstDate(koreanBefore, fallbackStart), firstDate(cinemaBefore, fallbackStart)].sort()[0]
  || fallbackStart;

const results = [];
if (selectedTabs.has("updates")) {
  results.push(await fillMissingDates({
    name: "updates",
    readArchive: readUpdateArchive,
    fetchItems: ({ limit, excludeItems }) => getLatestUpdates({
      limit: Math.max(80, limit),
      excludeItems,
    }),
    archiveItems: archiveUpdates,
    startKey: process.env.FULL_HISTORY === "1" ? starts.updates : process.env.BACKFILL_UPDATES_START_DATE || firstDate(updatesBefore, startKey),
    target,
  }));
}
if (selectedTabs.has("koreanCode")) {
  results.push(await fillMissingDates({
    name: "koreanCode",
    readArchive: readKoreanCodeArchive,
    fetchItems: ({ limit, excludeItems }) => getLatestKoreanCodeUpdates({
      limit: Math.max(500, limit),
      excludeItems,
    }),
    archiveItems: archiveKoreanCodeUpdates,
    startKey,
    target,
  }));
}
if (selectedTabs.has("cinema")) {
  results.push(await fillMissingDates({
    name: "cinema",
    readArchive: readCinemaArchive,
    fetchItems: ({ limit, excludeItems }) => getLatestCinemaUpdates({
      limit: Math.max(500, limit),
      excludeItems,
    }),
    archiveItems: archiveCinemaUpdates,
    startKey,
    target,
  }));
}

console.log(JSON.stringify({
  ok: results.every((result) => result.complete),
  target,
  selectedTabs: [...selectedTabs],
  startKey,
  today: todayKstKey(),
  results,
}, null, 2));
