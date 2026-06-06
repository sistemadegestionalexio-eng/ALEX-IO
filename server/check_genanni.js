require('dotenv').config();
const { supabaseAdmin } = require('./services/supabaseClient');

async function findTenant() {
  const email = 'genanni2015@gmail.com';
  console.log(`\nBuscando al usuario con email: ${email}`);

  const { data: user, error: userError } = await supabaseAdmin
    .from('users')
    .select('*')
    .eq('email', email)
    .maybeSingle();

  if (userError) {
    console.error('Error buscando usuario:', userError);
    return;
  }

  if (!user) {
    console.log(`❌ No se encontró ningún usuario con el email ${email} en la tabla 'users'.`);
    
    // Check if they exist in auth.users
    const { data: authUsers, error: authError } = await supabaseAdmin.auth.admin.listUsers();
    if (!authError && authUsers?.users) {
      const authUser = authUsers.users.find(u => u.email === email);
      if (authUser) {
        console.log(`⚠️ IMPORTANTE: El usuario existe en 'auth.users' (ID: ${authUser.id}) pero NO tiene registro en la tabla pública 'users'. ¡Falta sincronizar!`);
      } else {
        console.log(`❌ Tampoco se encontró en 'auth.users'. ¡El usuario no se ha registrado todavía!`);
      }
    }
    return;
  }

  console.log('✅ Usuario encontrado en tabla pública:');
  console.log(`   ID: ${user.id}`);
  console.log(`   Plan: ${user.plan}`);
  console.log(`   Rol: ${user.role}`);
  console.log(`   Compañía: ${user.company_name || 'N/A'}`);

  console.log(`\nBuscando sesiones/bots asociados al tenant ${user.id}...`);
  const { data: sessions, error: sessionError } = await supabaseAdmin
    .from('whatsapp_sessions')
    .select('instance_id, status, provider, company_name')
    .eq('tenant_id', user.id);

  if (sessionError) {
    console.error('Error buscando sesiones:', sessionError);
  } else if (!sessions || sessions.length === 0) {
    console.log('❌ No hay ningún bot/sesión registrada para este usuario.');
  } else {
    console.log(`✅ Se encontraron ${sessions.length} bot(s):`);
    sessions.forEach(s => {
      console.log(`   - Instancia: ${s.instance_id} | Canal: ${s.provider || 'whatsapp'} | Estado: ${s.status} | Nombre: ${s.company_name}`);
    });
  }
}

findTenant().catch(console.error);
