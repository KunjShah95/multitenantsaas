/**
 * Social intent detection. Deliberately transparent (regex + weights, no ML) so learners can
 * read, tweak, and reason about every point awarded.
 */
interface Pattern {
  re: RegExp;
  weight: number;
  label: string;
}

const POSITIVE: Pattern[] = [
  { re: /\b(looking for|searching for|in search of|need(?:s|ed)? (?:a|an|some)?)\b/i, weight: 35, label: "states a need" },
  { re: /\b(any(?:one)? (?:know|recommend|suggest)|can (?:any|some)one (?:recommend|suggest)|recommendations?\b|recommend (?:a|an)\b)/i, weight: 35, label: "asks for recommendations" },
  { re: /\b(switching from|moving away from|alternatives? to|replac(?:e|ing))\b/i, weight: 30, label: "evaluating switch" },
  { re: /\b(budget|quote|pricing|how much|per month|cost of)\b/i, weight: 20, label: "mentions budget/price" },
  { re: /\b(this week|asap|urgent(?:ly)?|today|by (?:friday|monday|next week)|immediately)\b/i, weight: 20, label: "has urgency" },
  { re: /\b(hiring|opening (?:a|our)|new (?:location|studio|office|branch)|just launched|expanding)\b/i, weight: 15, label: "growth event" },
  { re: /\b(near me|nearby|in town|around here)\b/i, weight: 10, label: "local intent" },
];

const NEGATIVE: Pattern[] = [
  { re: /\b(not looking|no longer looking|don'?t need|already (?:found|hired|have))\b/i, weight: -60, label: "not in market" },
  { re: /\b(giveaway|follow (?:for|4) follow|dm for promo|crypto|nft)\b/i, weight: -50, label: "spam-like" },
];

export interface IntentResult {
  intent: number;
  matched: string[];
}

export function scoreIntent(text: string): IntentResult {
  let total = 0;
  const matched: string[] = [];
  for (const p of [...POSITIVE, ...NEGATIVE]) {
    if (p.re.test(text)) {
      total += p.weight;
      matched.push(p.label);
    }
  }
  return { intent: Math.max(0, Math.min(100, total)), matched };
}
