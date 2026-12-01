import { createClient } from '@supabase/supabase-js';

// Publishable (client-safe) credentials. Row Level Security protects all data.
// Override with VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY in Vercel if needed.
const url = import.meta.env.VITE_SUPABASE_URL || 'https://fddkiefcrduaqzjtubyn.supabase.co';
const key = import.meta.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_PjkTeY8-4zwLaNTGqDh4Qw_vaGcAXtf';

export const supabase = createClient(url, key);
