require('dotenv').config();
const { supabaseAdmin } = require('./services/supabaseClient');

async function findTenant() {
  const { data: users, error: userError } = await supabaseAdmin
    .from('users')
    .select('email, id, plan, role');

  if (userError) {
    console.error('Error buscando usuario:', userError);
    return;
  }

  console.log("ALL EMAILS IN USERS TABLE:");
  users.forEach(u => console.log(u.email));
}

findTenant().catch(console.error);
