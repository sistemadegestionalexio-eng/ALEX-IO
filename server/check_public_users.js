require('dotenv').config();
const { supabaseAdmin } = require('./services/supabaseClient');

async function check() {
  const { data, error } = await supabaseAdmin.from('users').select('email');
  if (error) console.error(error);
  else console.log(data);
}
check();
