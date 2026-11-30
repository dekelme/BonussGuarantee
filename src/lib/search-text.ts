function normalize(text: string) {
  return text.toLocaleLowerCase('he-IL').replace(/[\u0591-\u05bd\u05bf-\u05c7"'״׳.,-]/g, '');
}

export function searchTerms(query: string) {
  return normalize(query).trim().split(/\s+/).filter(Boolean);
}

export function matchesSearchText(text: string, terms: string[]) {
  if (!terms.length) return true;
  const normalized = normalize(text);
  return terms.every((term) => normalized.includes(term));
}
