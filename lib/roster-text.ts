/** 붙여 넣은 명단에서 이름을 읽는다. 번호, 쉼표, 줄바꿈을 걷어 낸다. */
export function parseRosterText(raw: string): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  const chunks = raw
    .split(/[\n,，、/|]+/)
    .map((part) => part.replace(/^\s*\d+\s*[.)、:：-]?\s*/, "").trim())
    .filter(Boolean);
  for (const name of chunks) {
    const key = name.replace(/\s+/g, "");
    if (!key || seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  return names;
}
