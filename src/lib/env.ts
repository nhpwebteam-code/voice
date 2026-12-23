export function getEnv() {
  return {
    geminiApiKey: process.env.GEMINI_API_KEY ?? "",
    elevenLabsApiKey: process.env.ELEVENLABS_API_KEY ?? "",
    groqApiKey: process.env.GROQ_API_KEY ?? "",
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
    supabaseAnonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
  };
}

export function isSupabaseConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  );
}
