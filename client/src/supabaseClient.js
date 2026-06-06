import { createClient } from '@supabase/supabase-js'

const envUrl = (import.meta.env.VITE_SUPABASE_URL || '').trim();
const envKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

const isValidSupabaseUrl = (url) => /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(url);
const isValidKey = (key) => key && key.startsWith('eyJ') && key.length > 50;

if (!envUrl || !isValidSupabaseUrl(envUrl)) {
    console.error('❌ Supabase: VITE_SUPABASE_URL is missing or invalid. Set it in your environment variables.');
}

if (!envKey || !isValidKey(envKey)) {
    console.error('❌ Supabase: VITE_SUPABASE_ANON_KEY is missing or invalid. Set it in your environment variables.');
}

export const diagnostics = {
    envUrl: !!envUrl,
    envKey: !!envKey,
    urlValid: isValidSupabaseUrl(envUrl),
    keyValid: isValidKey(envKey),
    version: '2.4.0'
};

let supabase = null;

if (envUrl && envKey) {
    try {
        supabase = createClient(envUrl, envKey, {
            auth: { persistSession: true, autoRefreshToken: true },
        });
    } catch (e) {
        console.error('❌ Supabase Init Error:', e.message);
    }
} else {
    console.error('❌ Supabase not initialized. App will not work without valid env vars.');
}

export { supabase };
