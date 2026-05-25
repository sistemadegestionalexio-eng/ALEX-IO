require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');
const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;
const supabase = createClient(supabaseUrl, supabaseKey);

supabase.from('messages').select('id,message_hash,audit_flag').limit(1).then(r => console.log('messages:', r.error ? r.error.message : r.data));
supabase.from('leads').select('*').limit(1).then(r => console.log('leads:', r.error ? r.error.message : r.data));
