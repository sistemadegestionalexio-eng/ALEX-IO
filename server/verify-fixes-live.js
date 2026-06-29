require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');

const SUPABASE_URL = 'https://euknjjnjcgdlksrcbkde.supabase.co';
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY;

const EMAIL = 'visasytrabajos@gmail.com';
const PASSWORD = 'AlexioAdmin2026';
const BACKEND_URL = 'https://whatsapp-fullstack-ylsx.onrender.com';

const adminClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false }
});

const anonClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { autoRefreshToken: false, persistSession: false }
});

function generateUUID() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
    var r = Math.random() * 16 | 0, v = c == 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}

async function run() {
  console.log("=========================================");
  console.log("ALEX IO — Live SuperAdmin Fix Verification");
  console.log("=========================================");

  // 1. Get JWT Token
  console.log("\nLogging in as SuperAdmin...");
  const { data: signInData, error: signInErr } = await anonClient.auth.signInWithPassword({
    email: EMAIL,
    password: PASSWORD
  });

  if (signInErr) {
    console.error("❌ Login failed:", signInErr.message);
    process.exit(1);
  }

  const token = signInData.session.access_token;
  console.log("✅ SuperAdmin JWT obtained successfully!");

  const headers = {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${token}`
  };

  // ============================================================
  // TEST 1: Create Partner
  // ============================================================
  console.log("\n-----------------------------------------");
  console.log("TEST 1: Creating Partner (POST /api/superadmin/partners/create-full)");
  console.log("-----------------------------------------");

  const testPartnerEmail = `verify-partner-${Date.now()}@example.com`;
  const partnerPayload = {
    email: testPartnerEmail,
    password: 'TestPassword12345!',
    company_name: 'Verify Partner Corp',
    type: 'reseller',
    website: 'https://verify-partner.com'
  };

  console.log(`Sending payload for email: ${testPartnerEmail}`);
  const partnerResponse = await fetch(`${BACKEND_URL}/api/superadmin/partners/create-full`, {
    method: 'POST',
    headers: headers,
    body: JSON.stringify(partnerPayload)
  });

  console.log(`HTTP Status: ${partnerResponse.status} ${partnerResponse.statusText}`);
  const partnerResult = await partnerResponse.json();
  console.log("Response JSON:", JSON.stringify(partnerResult, null, 2));

  let testUserId = null;
  if (partnerResponse.ok && partnerResult.success) {
    testUserId = partnerResult.user_id;
    console.log(`✅ Partner endpoint test passed. Created user ID: ${testUserId}`);
    
    // Simulate SuperAdmin Partner Manager: Fetch partners list
    console.log("\nSimulating Dashboard: Fetching partners list (GET /api/superadmin/partners)...");
    const listPartnersRes = await fetch(`${BACKEND_URL}/api/superadmin/partners`, {
      method: 'GET',
      headers: headers
    });
    const listPartnersJson = await listPartnersRes.json();
    const foundPartner = (listPartnersJson.partners || []).find(p => p.user_id === testUserId);
    if (foundPartner) {
      console.log(`✅ Success: Created partner found in listing! ID: ${foundPartner.id}, Status: ${foundPartner.status}`);
    } else {
      console.error("❌ Error: Created partner NOT found in listing!");
    }

    // Query partner from Supabase public.partners
    const { data: partnerData, error: partnerDbErr } = await adminClient
      .from('partners')
      .select('*')
      .eq('user_id', testUserId)
      .single();
    
    if (partnerDbErr) {
      console.error("❌ Error querying partner from database:", partnerDbErr.message);
    } else {
      console.log("\nSupabase public.partners record found:");
      console.log(`  ID: ${partnerData.id}`);
      console.log(`  Referral Code: ${partnerData.referral_code}`);
      console.log(`  Status: ${partnerData.status} (Expected: active)`);
      if (partnerData.status === 'active') {
        console.log("✅ DB Status ENUM Fix verified! Status is active.");
      } else {
        console.error("❌ DB Status ENUM Fix failed! Status is not active.");
      }
    }

    // Clean up created test partner and auth user
    console.log("\nCleaning up test partner...");
    const { error: delPartnerErr } = await adminClient.from('partners').delete().eq('user_id', testUserId);
    if (delPartnerErr) console.error("Failed to delete partner row:", delPartnerErr.message);
    
    const { error: delUserErr } = await adminClient.from('users').delete().eq('id', testUserId);
    if (delUserErr) console.error("Failed to delete public.users row:", delUserErr.message);

    const { error: delAuthErr } = await adminClient.auth.admin.deleteUser(testUserId);
    if (delAuthErr) {
      console.error("Failed to delete auth user:", delAuthErr.message);
    } else {
      console.log("✅ Test partner cleanup complete.");
    }
  } else {
    console.error("❌ Partner creation failed!");
  }

  // ============================================================
  // TEST 2: Delete Bot
  // ============================================================
  console.log("\n-----------------------------------------");
  console.log("TEST 2: Deleting Bot (POST /api/saas/superadmin/bot-action)");
  console.log("-----------------------------------------");

  const testBotId = generateUUID();
  console.log(`Inserting mock bot with valid UUID: ${testBotId}`);
  
  // Insert mock records
  const { error: insBotErr } = await adminClient.from('bots').insert({
    id: testBotId,
    tenant_id: '690ae52d-def1-4073-bb33-ce09e32701ad', // SuperAdmin tenant ID
    name: 'Verify Mock Bot',
    status: 'online'
  });
  if (insBotErr) console.error("Failed to insert mock bot:", insBotErr.message);

  const { error: insSessErr } = await adminClient.from('whatsapp_sessions').insert({
    instance_id: testBotId,
    tenant_id: '690ae52d-def1-4073-bb33-ce09e32701ad',
    status: 'online',
    owner_email: EMAIL,
    session_id: `session_${testBotId}`,
    key_type: 'verify_test',
    key_id: 'verify_test',
    value: 'verify_test'
  });
  if (insSessErr) console.error("Failed to insert mock session:", insSessErr.message);

  // Simulate SuperAdmin Bot Manager: Fetch bots list before delete
  console.log("\nSimulating Dashboard: Fetching bots list (GET /api/superadmin/bots-health)...");
  const listBotsRes = await fetch(`${BACKEND_URL}/api/superadmin/bots-health`, {
    method: 'GET',
    headers: headers
  });
  const listBotsJson = await listBotsRes.json();
  const foundBotBefore = (listBotsJson.bots || []).find(b => b.instance_id === testBotId);
  if (foundBotBefore) {
    console.log(`✅ Success: Mock bot found in listing! Name: ${foundBotBefore.name}, Status: ${foundBotBefore.status}`);
  } else {
    console.error("❌ Error: Mock bot NOT found in listing before deletion!");
  }

  console.log("\nCalling bot delete action endpoint...");
  const botDelResponse = await fetch(`${BACKEND_URL}/api/saas/superadmin/bot-action`, {
    method: 'POST',
    headers: headers,
    body: JSON.stringify({ instanceId: testBotId, action: 'delete' })
  });

  console.log(`HTTP Status: ${botDelResponse.status} ${botDelResponse.statusText}`);
  const botDelResult = await botDelResponse.json();
  console.log("Response JSON:", JSON.stringify(botDelResult, null, 2));

  if (botDelResponse.ok && botDelResult.success) {
    // Simulate SuperAdmin Bot Manager: Fetch bots list after delete (refresh page simulation)
    console.log("\nSimulating Dashboard (Refresh): Fetching bots list again...");
    const refreshBotsRes = await fetch(`${BACKEND_URL}/api/superadmin/bots-health`, {
      method: 'GET',
      headers: headers
    });
    const refreshBotsJson = await refreshBotsRes.json();
    const foundBotAfter = (refreshBotsJson.bots || []).find(b => b.instance_id === testBotId);
    if (!foundBotAfter) {
      console.log("✅ Success: Bot disappears from the list immediately and does not reappear on refresh!");
    } else {
      console.error("❌ Error: Bot is still in the listing after deletion!");
    }

    console.log("\nChecking if bot still exists in database...");
    const { data: botRow } = await adminClient
      .from('bots')
      .select('*')
      .eq('id', testBotId);
    
    const { data: sessRow } = await adminClient
      .from('whatsapp_sessions')
      .select('*')
      .eq('instance_id', testBotId);

    console.log(`Query public.bots for id='${testBotId}': found ${botRow?.length || 0} rows`);
    console.log(`Query public.whatsapp_sessions for instance_id='${testBotId}': found ${sessRow?.length || 0} rows`);

    if (botRow?.length === 0 && sessRow?.length === 0) {
      console.log("✅ Bot deletion database check passed! No orphaned rows left.");
    } else {
      console.error("❌ Bot deletion failed! Rows still exist in DB.");
      await adminClient.from('bots').delete().eq('id', testBotId);
      await adminClient.from('whatsapp_sessions').delete().eq('instance_id', testBotId);
    }
  } else {
    console.error("❌ Bot deletion request failed!");
    await adminClient.from('bots').delete().eq('id', testBotId);
    await adminClient.from('whatsapp_sessions').delete().eq('instance_id', testBotId);
  }

  // ============================================================
  // TEST 3: Delete Tenant
  // ============================================================
  console.log("\n-----------------------------------------");
  console.log("TEST 3: Deleting Tenant (DELETE /api/admin/tenants/:tenantId)");
  console.log("-----------------------------------------");

  const testTenantEmail = `verify-tenant-${Date.now()}@example.com`;
  console.log(`Creating mock tenant user: ${testTenantEmail}`);
  
  const { data: newTenantUser, error: crTenantErr } = await adminClient.auth.admin.createUser({
    email: testTenantEmail,
    password: 'TestPassword12345!',
    email_confirm: true
  });

  if (crTenantErr || !newTenantUser?.user) {
    console.error("Failed to create mock tenant auth user:", crTenantErr?.message);
    return;
  }

  const testTenantId = newTenantUser.user.id;
  console.log(`Tenant created under auth.users with ID: ${testTenantId}`);
  
  // Wait for Supabase handle_new_user trigger to populate public.users
  console.log("Waiting 2 seconds for trigger to sync user to public.users...");
  await new Promise(r => setTimeout(r, 2000));

  // Verify the row exists in public.users
  const { data: verifyRow } = await adminClient.from('users').select('id,email').eq('id', testTenantId).single();
  if (verifyRow) {
    console.log(`Verified: row synced to public.users! Email: ${verifyRow.email}`);
  } else {
    console.warn("Warning: public.users row was not found yet.");
  }

  // Simulate SuperAdmin Tenant Manager: Fetch tenants list before delete
  console.log("\nSimulating Dashboard: Fetching tenants list (GET /api/superadmin/tenants)...");
  const listTenantsRes = await fetch(`${BACKEND_URL}/api/superadmin/tenants`, {
    method: 'GET',
    headers: headers
  });
  const listTenantsJson = await listTenantsRes.json();
  const foundTenantBefore = (listTenantsJson.tenants || []).find(t => t.id === testTenantId);
  if (foundTenantBefore) {
    console.log(`✅ Success: Tenant found in listing! Email: ${foundTenantBefore.email}`);
  } else {
    console.error("❌ Error: Tenant NOT found in listing before deletion!");
  }

  console.log(`\nTriggering delete endpoint for tenant ID: ${testTenantId}`);
  const tenantDelResponse = await fetch(`${BACKEND_URL}/api/admin/tenants/${testTenantId}`, {
    method: 'DELETE',
    headers: headers
  });

  console.log(`HTTP Status: ${tenantDelResponse.status} ${tenantDelResponse.statusText}`);
  const tenantDelResult = await tenantDelResponse.json();
  console.log("Response JSON:", JSON.stringify(tenantDelResult, null, 2));

  if (tenantDelResponse.ok && tenantDelResult.success) {
    // Simulate SuperAdmin Tenant Manager: Fetch tenants list after delete
    console.log("\nSimulating Dashboard (Refresh): Fetching tenants list again...");
    const refreshTenantsRes = await fetch(`${BACKEND_URL}/api/superadmin/tenants`, {
      method: 'GET',
      headers: headers
    });
    const refreshTenantsJson = await refreshTenantsRes.json();
    const foundTenantAfter = (refreshTenantsJson.tenants || []).find(t => t.id === testTenantId);
    if (!foundTenantAfter) {
      console.log("✅ Success: Tenant disappears from the list immediately!");
    } else {
      console.error("❌ Error: Tenant is still in the listing after deletion!");
    }

    console.log("\nVerifying tenant is deleted from public.users...");
    const { data: userRow } = await adminClient.from('users').select('*').eq('id', testTenantId);
    console.log(`Query public.users for id='${testTenantId}': found ${userRow?.length || 0} rows`);

    console.log("Verifying tenant is deleted from auth.users...");
    const { data: { users: allUsers } } = await adminClient.auth.admin.listUsers();
    const authUser = allUsers.find(u => u.id === testTenantId);
    console.log(`Query auth.users for id='${testTenantId}': ${authUser ? 'FOUND' : 'NOT FOUND'}`);

    if (userRow?.length === 0 && !authUser) {
      console.log("✅ Tenant deletion database check passed! No orphaned auth or user row left.");
    } else {
      console.error("❌ Tenant deletion failed! Rows still exist in DB.");
      await adminClient.from('users').delete().eq('id', testTenantId);
      await adminClient.auth.admin.deleteUser(testTenantId);
    }
  } else {
    console.error("❌ Tenant deletion request failed!");
    await adminClient.from('users').delete().eq('id', testTenantId);
    await adminClient.auth.admin.deleteUser(testTenantId);
  }

  console.log("\n=========================================");
  console.log("Verification checks complete.");
  console.log("=========================================");
}

run().catch(console.error);
