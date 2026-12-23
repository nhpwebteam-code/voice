export interface AmbienceTrack {
  id: string;
  name: string;
  filePath: string;
  loop: true;
  keywords: readonly string[];
}

export const DEFAULT_AMBIENCE_VOLUME = 0.12; // 12%
export const AMBIENCE_DUCK_FACTOR = 0.5; // lower by ~50% while a line is spoken
export const AMBIENCE_FADE_SEC = 2.0; // ~2s fade in/out on scene changes

export const AMBIENCE_TRACKS: readonly AmbienceTrack[] = [
  {
    id: "rain",
    name: "Rain",
    filePath: "/ambience/rain.mp3",
    loop: true,
    keywords: ["rain", "rainy", "storm", "drizzle", "downpour", "thunder", "wet window"],
  },
  {
    id: "forest",
    name: "Forest",
    filePath: "/ambience/forest.mp3",
    loop: true,
    keywords: ["forest", "woods", "trees", "jungle", "garden", "birds", "meadow", "park", "morning outdoors"],
  },
  {
    id: "night_crickets",
    name: "Night Crickets",
    filePath: "/ambience/night_crickets.mp3",
    loop: true,
    keywords: ["night", "crickets", "evening outdoors", "midnight", "dusk", "moonlight", "stars"],
  },
  {
    id: "wind",
    name: "Wind",
    filePath: "/ambience/wind.mp3",
    loop: true,
    keywords: ["wind", "breeze", "howling", "mountain", "cliff", "desert", "cold air", "gust"],
  },
  {
    id: "ocean",
    name: "Ocean",
    filePath: "/ambience/ocean.mp3",
    loop: true,
    keywords: ["ocean", "sea", "beach", "waves", "shore", "harbor", "coast", "ship", "boat"],
  },
  {
    id: "fireplace",
    name: "Fireplace",
    filePath: "/ambience/fireplace.mp3",
    loop: true,
    keywords: ["fireplace", "hearth", "fire", "campfire", "cozy", "warm home", "happy home", "cabin", "crackling"],
  },
  {
    id: "cafe",
    name: "Cafe",
    filePath: "/ambience/cafe.mp3",
    loop: true,
    keywords: ["cafe", "coffee", "restaurant", "market", "crowd", "town", "village", "street", "inn", "tavern"],
  },
  {
    id: "soft_piano",
    name: "Soft Piano",
    filePath: "/ambience/soft_piano.mp3",
    loop: true,
    keywords: ["sad", "tender", "romantic", "memory", "farewell", "emotional", "soft piano", "heartbreak", "gentle"],
  },
  {
    id: "tense_drone",
    name: "Tense Drone",
    filePath: "/ambience/tense_drone.mp3",
    loop: true,
    keywords: ["tense", "suspense", "horror", "eerie", "dark", "creak", "shadow", "fear", "danger", "hallway", "basement"],
  },
  {
    id: "calm_pad",
    name: "Calm Pad",
    filePath: "/ambience/calm_pad.mp3",
    loop: true,
    keywords: ["calm", "peaceful", "quiet", "dream", "bedtime", "sleep", "gentle night", "still", "soft"],
  },
] as const;

export function getAmbienceTrack(id?: string | null): AmbienceTrack | null {
  if (!id) return null;
  return AMBIENCE_TRACKS.find((t) => t.id === id) ?? null;
}

/**
 * Maps a short scene phrase from the LLM (e.g. "rain at night", "happy home", "tense")
 * to an ambience track ID. Returns null when nothing matches (silence).
 */
export function mapSceneToAmbienceId(scene?: string | null): string | null {
  const clean = (scene ?? "").trim().toLowerCase();
  if (!clean) return null;

  // Direct ID match first.
  const direct = AMBIENCE_TRACKS.find((t) => t.id === clean || t.name.toLowerCase() === clean);
  if (direct) return direct.id;

  // Match keywords; prefer more specific matches and let foreground sounds
  // (e.g. rain, storm, ocean, wind, fireplace) win over generic "night".
  const GENERIC_KEYWORDS = new Set(["night", "dark", "soft", "quiet", "still"]);
  let bestId: string | null = null;
  let bestScore = 0;

  for (const track of AMBIENCE_TRACKS) {
    let score = 0;
    for (const kw of track.keywords) {
      if (clean.includes(kw)) {
        score += GENERIC_KEYWORDS.has(kw) ? 2 : 10 + kw.length;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestId = track.id;
    }
  }

  return bestId;
}

export interface AmbienceSettings {
  enabled: boolean;
  volume: number; // 0..1 (default 0.12)
  trackId: string | null; // null = auto from scene
}

export const DEFAULT_AMBIENCE_SETTINGS: AmbienceSettings = {
  enabled: false,
  volume: DEFAULT_AMBIENCE_VOLUME,
  trackId: null,
};
