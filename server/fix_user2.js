require('dotenv').config({ path: './server/.env' });
const { supabaseAdmin } = require('./server/services/supabaseClient'); // Fix path

async function syncUser() {
  const email = 'genanni2015@gmail.com';
  const id = '58dafcbf-21d1-4c82-a9b6-285d4a425f14'; // From the screenshot

  console.log(`Intentando sincronizar usuario ${email} a la tabla public.users...`);

  // Insert or upsert into public.users
  const { data, error } = await supabaseAdmin
    .from('users')
    .upsert({
      id: id,
      email: email,
      plan: 'FREE', // Default plan
      created_at: new Date().toISOString()
    }, { onConflict: 'id' });

  if (error) {
    console.error('❌ Error al sincronizar el usuario:', error);
  } else {
    console.log(`✅ Usuario ${email} insertado correctamente en public.users.`);
    console.log('¡Ahora DEBE aparecer en el panel SuperAdmin!');
  }
}

syncUser().catch(console.error);
