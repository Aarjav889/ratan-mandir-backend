// "Choose What You Seek" purposes. Keep in sync with frontend/src/lib/purposeTaxonomy.ts.
export const PURPOSES = [
  { slug: "protection", label: "Protection" },
  { slug: "prosperity", label: "Prosperity" },
  { slug: "love", label: "Love & Relationships" },
  { slug: "peace", label: "Peace & Calm" },
  { slug: "focus", label: "Focus & Clarity" },
  { slug: "success", label: "Success" },
  { slug: "confidence", label: "Confidence" },
  { slug: "spiritual-growth", label: "Spiritual Growth" },
  { slug: "positive-energy", label: "Positive Energy" },
  { slug: "meditation", label: "Meditation" },
  { slug: "wellness", label: "Health & Wellness" },
] as const;

export const PURPOSE_SLUGS = PURPOSES.map((p) => p.slug) as [string, ...string[]];
export const SIDDH_FEE = 100;
