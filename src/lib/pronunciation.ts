export const DEFAULT_PRONUNCIATIONS: Record<string, string> = {
  Ammu: "Ah-moo",
  Raju: "Rah-joo",
  Sita: "See-tah",
  Lakshmi: "Luksh-mee",
  Priya: "Pree-yah",
  Arjun: "Ar-joon",
  Kiran: "Kee-run",
  Ananya: "Uh-nun-yah",
  Vikram: "Vik-rum",
  Meera: "Mee-rah",
};

const STORAGE_KEY = "narria:pronunciations:v1";

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Replaces matching whole words with their phonetic respellings for TTS only.
 * Never mutates displayed story text.
 */
export function applyPronunciations(
  text: string,
  customEntries: Record<string, string> = {},
): string {
  const merged: Record<string, string> = {
    ...DEFAULT_PRONUNCIATIONS,
    ...customEntries,
  };

  const keys = Object.keys(merged)
    .map((k) => k.trim())
    .filter((k) => k.length > 0 && merged[k]?.trim())
    // Replace longer names first so multi-word entries match cleanly.
    .sort((a, b) => b.length - a.length);

  if (keys.length === 0) return text;

  let output = text;
  for (const word of keys) {
    const respelling = merged[word].trim();
    const regex = new RegExp(`\\b${escapeRegExp(word)}\\b`, "gi");
    output = output.replace(regex, respelling);
  }
  return output;
}

export function loadCustomPronunciations(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return {};
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof k === "string" && typeof v === "string" && k.trim() && v.trim()) {
        clean[k.trim()] = v.trim();
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function saveCustomPronunciations(entries: Record<string, string>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Ignore storage errors.
  }
}
