import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

/** Vybere úložiště dat: Supabase (když je vyplněný config.js), jinak demo v prohlížeči. */
export async function initApi() {
  if (SUPABASE_URL && SUPABASE_ANON_KEY) {
    const { createSupabaseBackend } = await import('./backend-supabase.js');
    return createSupabaseBackend(SUPABASE_URL, SUPABASE_ANON_KEY);
  }
  const { createLocalBackend } = await import('./backend-local.js');
  return createLocalBackend();
}
