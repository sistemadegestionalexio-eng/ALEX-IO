/**
 * server/routes/superadmin/billingRoutes.js
 *
 * Refactor de estructura (21 octubre 2026) -- extraído textual de
 * superadmin.js, cero cambio de comportamiento. Overview de billing,
 * cambio de plan/addons, créditos, costo de IA, promos y config de
 * planes.
 */
const express = require('express');
const router = express.Router();
const { db, safeError, PLAN_PRICES, logAdminAction } = require('./_shared');
const { raise_platform_alert } = require('../../utils/platformAlerts');

// ── GET /api/superadmin/billing-overview ──────────────────────
// Returns billing status for ALL tenants — the SuperAdmin billing dashboard
router.get('/billing-overview', async (req, res) => {
    try {
        const { data, error } = await db
            .from('users')
            .select(`
                id, email, company_name, plan,
                subscription_status, subscription_ends_at,
                monthly_message_limit, monthly_messages_used,
                campaign_credits_balance, webchat_enabled,
                last_payment_at, payment_provider,
                stripe_customer_id, mp_subscription_id,
                created_at
            `)
            .order('created_at', { ascending: false });

        if (error) throw error;

        // Enrich with payment history
        const tenantIds = (data || []).map(u => u.id);
        const { data: payments } = await db
            .from('payments')
            .select('tenant_id, amount_usd, status, created_at, provider, type')
            .in('tenant_id', tenantIds)
            .order('created_at', { ascending: false });

        const paymentsByTenant = {};
        for (const p of payments || []) {
            if (!paymentsByTenant[p.tenant_id]) paymentsByTenant[p.tenant_id] = [];
            if (paymentsByTenant[p.tenant_id].length < 3) paymentsByTenant[p.tenant_id].push(p);
        }

        // 2 sep 2026: info de "Plan Closer" (sección 128, CLAUDE.md) --
        // teléfono/email de contacto que deja el closer al tocar el
        // paywall, para que el SuperAdmin pueda hacer seguimiento
        // comercial sin abrir Supabase a mano.
        // 11 sep 2026: se suma `campaigns_purchased` a esta misma query (una
        // sola query batch, ya existente para Plan Closer) -- así la ficha
        // de cada tenant en BillingAdmin.tsx puede mostrar/prender el addon
        // de Campañas sin una consulta aparte.
        const { data: closerSettings } = await db
            .from('business_settings')
            .select('tenant_id, closer_mode_enabled, closer_contact_phone, closer_contact_email, closer_free_leads_used, closer_paid_campaign_credits, campaigns_purchased')
            .in('tenant_id', tenantIds);
        const closerByTenant = {};
        for (const c of closerSettings || []) closerByTenant[c.tenant_id] = c;

        const enriched = (data || []).map(u => ({
            ...u,
            usage_pct: u.monthly_message_limit > 0
                ? Math.round((u.monthly_messages_used / u.monthly_message_limit) * 100)
                : 0,
            recent_payments: paymentsByTenant[u.id] || [],
            closer: closerByTenant[u.id] || null,
            campaigns_purchased: !!closerByTenant[u.id]?.campaigns_purchased
        }));

        // 22 agosto 2026: users.plan tiene mayúscula y minúscula mezcladas en
        // la base -- activatePlan() (pagos reales vía webhook) escribe en
        // minúscula, /set-plan (SuperAdmin manual) escribe en MAYÚSCULA a
        // propósito. Comparar sin normalizar dejaba tenants uppercase fuera
        // de "paid" Y de "free" a la vez (desaparecían de las 2 métricas),
        // y el MRR quedaba subestimado. Mismo bug/fix ya aplicado hoy en
        // BillingTab.jsx, WebBotConnect.jsx y EnterpriseMeta.tsx.
        const planLower = u => String(u.plan || '').toLowerCase();

        // Summary stats
        const stats = {
            total:       enriched.length,
            paid:        enriched.filter(u => ['pro', 'enterprise'].includes(planLower(u))).length,
            free:        enriched.filter(u => !u.plan || planLower(u) === 'free' || planLower(u) === 'starter').length,
            expired:     enriched.filter(u => u.subscription_status === 'expired').length,
            grace:       enriched.filter(u => u.subscription_status === 'grace_period').length,
            mrr_usd:     enriched.filter(u => planLower(u) === 'pro').length * 147 +
                         enriched.filter(u => planLower(u) === 'enterprise').length * 297
        };

        res.json({ tenants: enriched, stats });
    } catch (e) {
        console.error('[SUPERADMIN] billing-overview error:', e.message);
        res.status(500).json({ error: safeError(e) });
    }
});

// ── POST /api/superadmin/set-plan ─────────────────────────────
// Manually override a tenant's plan
router.post('/set-plan', async (req, res) => {
    const { tenantId, months = 1, referralPartnerId } = req.body;
    // Mayúscula a propósito -- todo el resto del sistema (req.tenant.plan
    // vía planResolver.js, hasAddon(), etc.) compara en mayúscula. Antes
    // esto escribía en minúscula, lo que en la práctica dejaba a
    // planResolver.js sin forma de reconocer 'ENTERPRISE' acá adentro
    // hasta que se normaliza en la lectura -- se acepta cualquier casing
    // de entrada para no romper al frontend viejo que todavía manda
    // minúscula.
    const plan = String(req.body.plan || '').toUpperCase();
    const VALID_PLANS = ['FREE', 'STARTER', 'PRO', 'ENTERPRISE'];
    const PLAN_LIMITS = { FREE: 0, STARTER: 3000, PRO: 30000, ENTERPRISE: 50000 };

    if (!tenantId || !VALID_PLANS.includes(plan)) {
        return res.status(400).json({ error: 'tenantId y plan válido requeridos' });
    }

    const endsAt = new Date();
    endsAt.setMonth(endsAt.getMonth() + months);

    try {
        const { error } = await db.from('users').update({
            plan,
            subscription_status:   plan === 'FREE' ? 'expired' : 'active',
            monthly_message_limit: PLAN_LIMITS[plan] || 0,
            subscription_ends_at:  plan === 'FREE' ? null : endsAt.toISOString(),
            updated_at:            new Date().toISOString()
        }).eq('id', tenantId);

        if (error) throw error;

        console.log(`🔧 [SUPERADMIN] Plan ${plan} set for tenant ${tenantId} by ${req.tenant.email}`);
        await logAdminAction(req, 'set_plan', tenantId, { plan, months });

        // 1 sep 2026: alta manual por transferencia bancaria -- no pasa por
        // ningún webhook, así que sin esto nunca generaba comisión de
        // afiliado. Mismo motor real (commissionEngine.js) que ya usan
        // PayPal/MercadoPago/etc. -- si el tenant no tenía un referral
        // todavía (venta directa por transferencia, no por link de
        // afiliado), se crea uno ya en estado "paying" con el partner que
        // el SuperAdmin eligió a mano.
        let commissionResult = null;
        if (referralPartnerId && plan !== 'FREE') {
            try {
                const PLANS = require('../../config/plans');
                const { markReferralConverted, generateCommission } = require('../../services/commissionEngine');

                const { data: partner, error: partnerErr } = await db
                    .from('partners')
                    .select('id')
                    .eq('id', referralPartnerId)
                    .single();

                if (partnerErr || !partner) {
                    console.warn(`⚠️ [SUPERADMIN] referralPartnerId ${referralPartnerId} no encontrado -- se activó el plan igual, sin comisión.`);
                } else {
                    const { data: existingReferral } = await db
                        .from('referrals')
                        .select('id')
                        .eq('tenant_id', tenantId)
                        .maybeSingle();

                    if (!existingReferral) {
                        const { error: referralInsertErr } = await db.from('referrals').insert({
                            partner_id: referralPartnerId,
                            tenant_id: tenantId,
                            referred_user_id: tenantId,
                            attribution_source: 'manual_superadmin',
                            referral_code: 'manual',
                            conversion_status: 'paying',
                            converted_at: new Date().toISOString()
                        });
                        if (referralInsertErr) throw referralInsertErr;
                    } else {
                        await markReferralConverted({ tenantId });
                    }

                    const realPlan = PLANS.getPlan(plan);
                    commissionResult = await generateCommission({
                        tenantId,
                        invoiceId: `manual-${Date.now()}`,
                        subscriptionId: null,
                        amount: realPlan ? realPlan.price_monthly : 0,
                        currency: 'USD',
                        billingProvider: 'manual_transfer'
                    });
                }
            } catch (commErr) {
                console.error('❌ [SUPERADMIN] Error generando comisión manual:', {
                    message: commErr?.message,
                    code:    commErr?.code,
                    details: commErr?.details,
                    hint:    commErr?.hint,
                    stack:   commErr?.stack
                });
            }
        }

        res.json({
            success: true,
            message: `Plan ${plan} activado para tenant ${tenantId}`,
            commissionGenerated: !!commissionResult
        });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// ── POST /api/superadmin/set-addon ────────────────────────────
// Prende/apaga un addon pago aparte (seguimiento, campañas) para un
// tenant puntual. No hay billing de addons automatizado todavía (13
// julio 2026, ver CLAUDE.md sección 11/26) -- este es el único lugar
// donde hoy se puede activar cualquiera de los dos sin tocar Supabase a
// mano. Enterprise ya los tiene incluidos automáticamente (ver
// server/services/addonAccess.js) y no necesita pasar por acá.
// 2 sep 2026: 'closer_mode_enabled' no es un addon pago como los demás --
// activa el dashboard restringido de "Plan Closer" (ver
// middleware/auth.js's enrichWithCloserMode() y
// SaasDashboard.jsx's CLOSER_ALLOWED_TABS). Se reusa este mismo endpoint
// genérico (tenantId + columna boolean en business_settings) en vez de
// crear uno nuevo -- el mecanismo de guardado es idéntico.
const VALID_ADDONS = ['followup_agent_purchased', 'campaigns_purchased', 'voice_agent_purchased', 'telnyx_sms_purchased', 'whatsapp_groups_purchased', 'closer_mode_enabled', 'outbound_dialer_purchased', 'language_tutor_purchased', 'interview_coach_purchased'];
router.post('/set-addon', async (req, res) => {
    const { tenantId, addon, enabled } = req.body;

    if (!tenantId || !VALID_ADDONS.includes(addon) || typeof enabled !== 'boolean') {
        return res.status(400).json({ error: `tenantId, addon (${VALID_ADDONS.join(' | ')}) y enabled (boolean) requeridos` });
    }

    try {
        const { error } = await db
            .from('business_settings')
            .upsert({ tenant_id: tenantId, [addon]: enabled }, { onConflict: 'tenant_id' });

        if (error) throw error;

        console.log(`🔧 [SUPERADMIN] Addon ${addon}=${enabled} set for tenant ${tenantId} by ${req.tenant.email}`);
        await logAdminAction(req, 'set_addon', tenantId, { addon, enabled });
        res.json({ success: true, addon, enabled });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// ── POST /api/superadmin/add-credits ──────────────────────────
// Manually add campaign credits to a tenant
router.post('/add-credits', async (req, res) => {
    const { tenantId, credits } = req.body;
    // SECURITY FIX (ISSUE-017): Validate credits is a finite integer within a safe range
    const creditsInt = parseInt(credits, 10);
    if (!tenantId || !credits || creditsInt <= 0 || !Number.isFinite(creditsInt)) {
        return res.status(400).json({ error: 'tenantId y credits > 0 requeridos' });
    }
    if (creditsInt > 50000) {
        return res.status(400).json({ error: 'Máximo 50.000 créditos por operación. Para más, realiza múltiples asignaciones.' });
    }

    try {
        const { data: user } = await db.from('users').select('campaign_credits_balance').eq('id', tenantId).single();
        const newBalance = (user?.campaign_credits_balance || 0) + creditsInt;

        const { error } = await db.from('users')
            .update({ campaign_credits_balance: newBalance })
            .eq('id', tenantId);

        if (error) throw error;

        console.log(`💰 [SUPERADMIN] Added ${creditsInt} credits to tenant ${tenantId} by ${req.tenant.email}`);
        await logAdminAction(req, 'add_credits', tenantId, { credits_added: creditsInt, new_balance: newBalance });
        res.json({ success: true, new_balance: newBalance });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// ── GET /api/superadmin/ai-costs-detail ──────────────────────
router.get('/ai-costs-detail', async (req, res) => {
    try {
        const since = new Date();
        since.setDate(since.getDate() - 30);

        const { data: logs } = await db
            .from('ai_usage_logs')
            .select('tenant_id, instance_id, provider, model, tokens_in, tokens_out, total_tokens, cost_usd, created_at')
            .gte('created_at', since.toISOString());

        const { data: users } = await db
            .from('users')
            .select('id, email, plan, worker_id');

        const userMap = {};
        for (const u of users || []) userMap[u.id] = u;

        const byTenant = {};
        for (const log of logs || []) {
            const tid = log.tenant_id;
            if (!byTenant[tid]) {
                const user = userMap[tid] || {};
                byTenant[tid] = {
                    tenant_id: tid,
                    email:     user.email || tid,
                    plan:      user.plan  || 'free',
                    worker_id: user.worker_id || null,
                    cost_usd:  0,
                    tokens:    0,
                    messages:  0
                };
            }
            byTenant[tid].cost_usd += log.cost_usd || 0;
            byTenant[tid].tokens   += log.total_tokens || 0;
            byTenant[tid].messages += 1;
        }

        const costs = Object.values(byTenant).map((c) => ({
            ...c,
            cost_usd: Math.round(c.cost_usd * 10000) / 10000,
            margin:   (PLAN_PRICES[c.plan] || 0) - c.cost_usd
        })).sort((a, b) => b.cost_usd - a.cost_usd);

        res.json({ costs });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// ── POST /api/superadmin/apply-promo ─────────────────────────
router.post('/apply-promo', async (req, res) => {
    const { tenantId, type, description, expires_days } = req.body;
    if (!tenantId || !type) return res.status(400).json({ error: 'tenantId y type requeridos' });

    try {
        let tid = tenantId;
        if (tenantId.includes('@')) {
            const { data: user } = await db.from('users').select('id').eq('email', tenantId).single();
            if (!user) return res.status(404).json({ error: 'Tenant no encontrado' });
            tid = user.id;
        }

        const expiresAt = new Date();
        expiresAt.setDate(expiresAt.getDate() + (expires_days || 30));

        // Apply promo based on type
        const updates = { updated_at: new Date().toISOString() };
        if (type === 'webchat_free')   updates.webchat_enabled = true;
        if (type === 'extra_credits')  updates.campaign_credits_balance = db.rpc ? 0 : undefined; // use RPC below
        if (type === 'discount_100')   { updates.plan = 'PRO'; updates.subscription_status = 'active'; updates.subscription_ends_at = expiresAt.toISOString(); updates.monthly_message_limit = 30000; }
        if (type === 'extra_messages') { /* handled via message limit bump */ }

        if (Object.keys(updates).length > 1) {
            const { error: updatesErr } = await db.from('users').update(updates).eq('id', tid);
            if (updatesErr) throw updatesErr;
        }

        // 18 nov 2026 (A18, tanda 1): el `.catch(async () => {...})` de abajo
        // parecía una red de seguridad real pero no lo era -- el cliente de
        // Supabase no rechaza la promesa ante un error de Postgrest (RPC
        // inexistente, parámetros inválidos), resuelve {data, error}
        // normalmente. Si la RPC fallaba así, ese `.catch()` NUNCA corría:
        // ni el fallback manual se ejecutaba, ni se enteraba nadie. Ahora
        // se chequea `error` de verdad antes de decidir si hace falta el
        // fallback.
        if (type === 'extra_credits') {
            const { error: incErr } = await db.rpc('increment_user_credits', { p_user_id: tid, p_credits: 1000 });
            if (incErr) {
                console.error('[SUPERADMIN] increment_user_credits RPC falló, aplicando fallback manual:', {
                    message: incErr?.message, code: incErr?.code, details: incErr?.details, hint: incErr?.hint
                });
                // 18 nov 2026 (A18, verdict del dueño): "increment_user_credits
                // fallando significa que el cliente pagó y no recibió sus
                // créditos -- es A7 otra vez con plata. Loguear no lo ve
                // nadie." Se alerta SIEMPRE que la RPC falle, incluso si el
                // fallback manual de abajo sale bien -- que la RPC esté rota
                // es en sí mismo algo que alguien tiene que reconciliar/
                // investigar, no solo parchear en silencio esta vez.
                await raise_platform_alert(
                    'increment_user_credits_rpc_failed',
                    `La RPC increment_user_credits falló para el tenant ${tid} al aplicar la promo extra_credits. Se aplicó un fallback manual (+1000 créditos vía UPDATE directo) -- confirmar que el monto final es correcto.`,
                    tid,
                    { rpc_error: { message: incErr?.message, code: incErr?.code, details: incErr?.details, hint: incErr?.hint } }
                );
                const { data: u } = await db.from('users').select('campaign_credits_balance').eq('id', tid).single();
                const { error: fallbackErr } = await db.from('users').update({ campaign_credits_balance: (u?.campaign_credits_balance || 0) + 1000 }).eq('id', tid);
                if (fallbackErr) {
                    // Acá sí es el peor caso real: la RPC falló Y el fallback
                    // también -- el cliente no recibió nada. Alerta aparte
                    // (más grave) antes de tirar hacia el 500 general.
                    await raise_platform_alert(
                        'increment_user_credits_total_failure',
                        `CRÍTICO: la RPC increment_user_credits Y el fallback manual fallaron para el tenant ${tid}. El cliente NO recibió los créditos de la promo extra_credits.`,
                        tid,
                        { fallback_error: { message: fallbackErr?.message, code: fallbackErr?.code, details: fallbackErr?.details, hint: fallbackErr?.hint } }
                    );
                    throw fallbackErr;
                }
            }
        }

        if (type === 'extra_messages') {
            const { data: u } = await db.from('users').select('monthly_message_limit').eq('id', tid).single();
            const { error: msgLimitErr } = await db.from('users').update({ monthly_message_limit: (u?.monthly_message_limit || 0) + 5000 }).eq('id', tid);
            if (msgLimitErr) throw msgLimitErr;
        }

        // Log promo -- no fatal si la tabla todavía no existe (comentario
        // original), pero antes el `.catch(()=>{})` tampoco se enteraba de
        // un error real de Postgrest (RLS, columna) -- ahora se chequea y
        // se loguea completo, sin bloquear la respuesta (la promo ya se
        // aplicó arriba).
        const { error: promoLogErr } = await db.from('promotions').insert({
            tenant_id:   tid,
            type,
            description: description || '',
            expires_at:  expiresAt.toISOString(),
            applied_by:  req.tenant.email,
            created_at:  new Date().toISOString()
        });
        if (promoLogErr) {
            console.error('[SUPERADMIN] No se pudo registrar la promo en `promotions` (la promo ya se aplicó igual):', {
                message: promoLogErr?.message, code: promoLogErr?.code, details: promoLogErr?.details, hint: promoLogErr?.hint
            });
        }

        console.log(`🎁 [SUPERADMIN] Promo ${type} applied to tenant ${tid} by ${req.tenant.email}`);
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// ── POST /api/superadmin/update-plan-config ───────────────────
router.post('/update-plan-config', async (req, res) => {
    const { plan, price, discount, limit } = req.body;
    try {
        // 18 nov 2026 (A18, tanda 1): mismo patrón de falsa seguridad que
        // increment_user_credits -- el `.catch(()=>{})` nunca corría ante
        // un error de Postgrest (no rechaza la promesa). No fatal si la
        // tabla todavía no existe (comentario original), pero ahora el
        // error SÍ se loguea completo en vez de desaparecer.
        const { error: planConfigErr } = await db.from('plan_configs').upsert({
            plan_key:  plan,
            price_usd: price,
            discount_pct: discount || 0,
            message_limit: limit,
            updated_at: new Date().toISOString()
        }, { onConflict: 'plan_key' });
        if (planConfigErr) {
            console.error('[SUPERADMIN] No se pudo guardar plan_configs (puede que la tabla no exista todavía):', {
                message: planConfigErr?.message, code: planConfigErr?.code, details: planConfigErr?.details, hint: planConfigErr?.hint
            });
            // 18 nov 2026 (A18, verdict del dueño): config de pricing global,
            // no de un tenant puntual -- pero si no se guarda, el panel de
            // SuperAdmin muestra "actualizado" cuando en realidad el plan
            // sigue con el precio/límite viejo. Alerta global (tenant_id null).
            await raise_platform_alert(
                'plan_config_write_failed',
                `No se pudo guardar la configuración del plan "${plan}" (precio/descuento/límite). El panel mostró éxito pero el cambio no quedó persistido.`,
                null,
                { plan, price, discount, limit, write_error: { message: planConfigErr?.message, code: planConfigErr?.code, details: planConfigErr?.details, hint: planConfigErr?.hint } }
            );
        }
        await logAdminAction(req, 'update_plan_config', null, { plan, price, discount, limit });
        res.json({ success: true });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// ── Saldo prepago de YCloud (decisión 2 del dueño, 12 dic 2026) ──────────
// Modo `plataforma` -- Enterprise/a medida/marca blanca. OPT-IN explícito:
// un tenant `plataforma` que ya existe hoy NO empieza a descontarse solo
// con correr sql/88_YCLOUD_WALLET_PREPAGO.sql -- hace falta habilitarlo acá
// a mano, con un saldo inicial, para no cortarle el WhatsApp a un comercio
// real sin aviso.

// ── GET /api/superadmin/ycloud-wallet/:tenantId ───────────────
router.get('/ycloud-wallet/:tenantId', async (req, res) => {
    const { tenantId } = req.params;
    try {
        const { data: user, error: userErr } = await db
            .from('users')
            .select('ycloud_wallet_enabled, ycloud_wallet_balance_cents')
            .eq('id', tenantId)
            .maybeSingle();
        if (userErr) throw userErr;
        if (!user) return res.status(404).json({ error: 'Tenant no encontrado' });

        const { data: ledger, error: ledgerErr } = await db
            .from('ycloud_wallet_ledger')
            .select('type, amount_cents, balance_after_cents, direction, note, created_by, created_at')
            .eq('tenant_id', tenantId)
            .order('created_at', { ascending: false })
            .limit(50);
        if (ledgerErr) throw ledgerErr;

        res.json({
            success: true,
            enabled: user.ycloud_wallet_enabled,
            balanceCents: user.ycloud_wallet_balance_cents,
            ledger: ledger || []
        });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// ── POST /api/superadmin/ycloud-wallet/:tenantId/enable ───────
// Habilita la wallet para este tenant. No hace nada con el saldo -- usar
// /deposit para cargarlo, antes o después de habilitar.
router.post('/ycloud-wallet/:tenantId/enable', async (req, res) => {
    const { tenantId } = req.params;
    const enabled = req.body?.enabled !== false; // default true

    try {
        const { data: session } = await db
            .from('whatsapp_sessions')
            .select('ycloud_mode')
            .eq('tenant_id', tenantId)
            .eq('provider', 'ycloud')
            .maybeSingle();

        if (enabled && session?.ycloud_mode !== 'plataforma') {
            return res.status(400).json({
                error: 'Este tenant no está en modo "plataforma" de YCloud -- la wallet solo aplica ahí (modo "propia" paga directo a su propia cuenta de YCloud).',
                code: 'YCLOUD_WALLET_WRONG_MODE'
            });
        }

        const { error } = await db.from('users').update({ ycloud_wallet_enabled: enabled }).eq('id', tenantId);
        if (error) throw error;

        console.log(`💰 [SUPERADMIN] YCloud wallet ${enabled ? 'habilitada' : 'deshabilitada'} para tenant ${tenantId} por ${req.tenant?.email}`);
        await logAdminAction(req, 'ycloud_wallet_enable', tenantId, { enabled });
        res.json({ success: true, enabled });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

// ── POST /api/superadmin/ycloud-wallet/:tenantId/deposit ──────
// Carga saldo manualmente (no hay pasarela de pago conectada todavía --
// ver docs/PENDIENTES-ALEXIO.md punto 0, decisión 2: "decidir si es manual
// al principio o automático después". Esto es la mitad manual).
router.post('/ycloud-wallet/:tenantId/deposit', async (req, res) => {
    const { tenantId } = req.params;
    const amountCents = parseInt(req.body?.amountCents, 10);
    const note = typeof req.body?.note === 'string' ? req.body.note.slice(0, 500) : null;

    if (!Number.isFinite(amountCents) || amountCents <= 0) {
        return res.status(400).json({ error: 'amountCents > 0 requerido' });
    }
    if (amountCents > 100_000_00) { // 100.000 USD -- tope de sanity, no un límite de negocio real
        return res.status(400).json({ error: 'Máximo 100.000 USD por depósito. Para más, hacé múltiples cargas.' });
    }

    try {
        const { data, error } = await db.rpc('ycloud_wallet_deposit', {
            p_tenant_id: tenantId,
            p_amount_cents: amountCents,
            p_note: note,
            p_created_by: req.tenant?.email || 'unknown_admin'
        });
        if (error) throw error;

        const row = Array.isArray(data) ? data[0] : data;
        console.log(`💰 [SUPERADMIN] Depósito de ${amountCents} centavos en la wallet YCloud de ${tenantId} por ${req.tenant?.email}`);
        await logAdminAction(req, 'ycloud_wallet_deposit', tenantId, { amount_cents: amountCents, new_balance_cents: row?.balance_cents, note });
        res.json({ success: true, balanceCents: row?.balance_cents });
    } catch (e) {
        res.status(500).json({ error: safeError(e) });
    }
});

module.exports = router;
