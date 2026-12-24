import fs from "node:fs";

const manifest = JSON.parse(fs.readFileSync(
  new URL("../data/source-link-repairs-2026-12-15.json", import.meta.url), "utf8",
));

function linkKey(value) {
  try {
    const url = new URL(value);
    url.protocol = "https:";
    url.hostname = url.hostname.toLowerCase().replace(/^www\./, "");
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_|fbclid$|gclid$|ref$|source$|lang$)/i.test(key)) url.searchParams.delete(key);
    }
    url.searchParams.sort();
    if (url.pathname !== "/") url.pathname = url.pathname.replace(/\/+$/, "");
    return url.href;
  } catch {
    return "";
  }
}

const excluded = new Set(manifest.repairs.map((entry) => linkKey(entry.oldUrl)).filter(Boolean));
const contentRepairs = JSON.parse(fs.readFileSync(
  new URL("../data/content-repairs-2026-12-22.json", import.meta.url), "utf8",
));
for (const repair of contentRepairs) {
  if (["원문 삭제", "도박 홍보", "검색 결과 없음", "테스트용 더미"].includes(repair.reason)) {
    excluded.add(linkKey(repair.oldUrl));
  }
}
const offTopicCinema = new Set(contentRepairs
  .filter(repair => repair.tab === "cinema")
  .map(repair => linkKey(repair.oldUrl)));

export function isRejectedCinemaItem(item) {
  return offTopicCinema.has(linkKey(item.url)) ||
    /(?:crypto casino|casino (?:account|bonus|registration)|bitcoin casino|1xcasino|best gambling (?:sites|casinos)|online casino games|casino promos)/i.test(item.title || "");
}

export function isExcludedSourceUrl(value) {
  const key = linkKey(value);
  return Boolean(key && (excluded.has(key) || /^https:\/\/humtto\.vn\/san-pham\//i.test(key)));
}
