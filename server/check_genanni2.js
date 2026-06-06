require('dotenv').config();
const { supabaseAdmin } = require('./services/supabaseClient');

async function check() {
  console.log("Checking auth.users...");
  const { data, error } = await supabaseAdmin.auth.admin.listUsers();
  if (error) console.log(error);
  if (data?.users) {
     const u = data.users.find(x => x.email === 'genanni2015@gmail.com');
     if (u) console.log("FOUND IN AUTH:", u);
     else console.log("NOT FOUND IN AUTH");
  }
}
check();
