/**
 * server/services/ycloudWalletService.js
 *
 * Saldo prepago para el modo `plataforma` de YCloud (decisión 2 del dueño,
 * docs/PENDIENTES-ALEXIO.md punto 0, 12 dic 2026). Las cuentas altas
 * (Enterprise/a medida/marca blanca) depositan dinero y el consumo de
 * WhatsApp se descuenta mensaje por mensaje -- entrante Y saliente (el
 * hallazgo del mismo punto: el contador viejo, `middleware/messageLimit.js`,
 * solo contaba entrantes).
 *
 * OPT-IN por tenant (`users.ycloud_wallet_enabled`, default FALSE): esto
 * NUNCA debita ni bloquea nada para un tenant que no haya sido habilitado
 * explícitamente por un SUPERADMIN (ver routes/superadmin/billingRoutes.js)
 * -- los Enterprise/marca blanca que ya existen hoy en `plataforma` siguen
 * sin tocarse hasta que el dueño decida activarlos uno por uno, con un
 * saldo inicial cargado.
 */

const { supabase, isSupabaseEnabled } = require('./supabaseClient');
const { logError } = require('../utils/logger');

// Dedup en memoria para el aviso de saldo bajo -- mismo patrón que
// middleware/messageLimit.js (_alertsSent): se resetea si el proceso
// reinicia, es aceptable para un aviso (no para el descuento en sí, que sí
// es atómico en la base).
const _lowBalanceAlertSent = new Set();
const LOW_BALANCE_ALERT_TTL_MS = 24 * 60 * 60 * 1000;

function getCostPerMessageCents() {
    const raw = process.env.YCLOUD_WALLET_COST_PER_MESSAGE_CENTS;
    const n = raw ? parseInt(raw, 10) : NaN;
    return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Resuelve si esta instancia de YCloud tiene la wallet habilitada y, si
 * sí, para qué tenant. Devuelve null si no aplica (no es ycloud, no es
 * modo `plataforma`, o el tenant no tiene la wallet habilitada) -- en
 * todos esos casos el llamador debe tratarlo como "no cobrar, dejar
 * pasar", para no afectar a nadie que no haya optado explícitamente.
 */
async function resolveWalletContext(instanceId) {
    if (!isSupabaseEnabled || !instanceId) return null;

    try {
        const { data: session } = await supabase
            .from('whatsapp_sessions')
            .select('tenant_id, provider, ycloud_mode')
            .eq('instance_id', instanceId)
            .maybeSingle();

        if (!session || session.provider !== 'ycloud' || session.ycloud_mode === 'propia' || !session.tenant_id) {
            return null;
        }

        const { data: user } = await supabase
            .from('users')
            .select('ycloud_wallet_enabled')
            .eq('id', session.tenant_id)
            .maybeSingle();

        if (!user?.ycloud_wallet_enabled) return null;

        return { tenantId: session.tenant_id };
    } catch (e) {
        logError('[YCloudWallet] Error resolviendo el contexto de la wallet', e);
        return null;
    }
}

function maybeWarnLowBalance(tenantId, balanceCents, costCents) {
    const threshold = costCents * 50; // ~50 mensajes de margen
    if (balanceCents >= threshold) return;

    const key = tenantId;
    if (_lowBalanceAlertSent.has(key)) return;
    _lowBalanceAlertSent.add(key);
    setTimeout(() => _lowBalanceAlertSent.delete(key), LOW_BALANCE_ALERT_TTL_MS).unref?.();

    console.warn(`[YCloudWallet] 🟡 Tenant ${tenantId} con saldo bajo: $${(balanceCents / 100).toFixed(2)} (menos de ~50 mensajes). Avisar para que recargue.`);

    supabase.from('usage_alerts').insert({
        tenant_id: tenantId,
        threshold: 0,
        used: 0,
        limit_val: 0,
        severity: 'warning',
        created_at: new Date().toISOString(),
        // Reusa la tabla de alertas de messageLimit.js -- el dashboard de
        // uso ya la muestra; el texto de abajo distingue el origen.
        note: `Saldo bajo de wallet YCloud: $${(balanceCents / 100).toFixed(2)}`
    }).then(({ error }) => {
        if (error) logError('[YCloudWallet] No se pudo guardar la alerta de saldo bajo', error);
    }).catch((e) => logError('[YCloudWallet] No se pudo guardar la alerta de saldo bajo', e));
}

/**
 * Debita el costo de un mensaje (entrante o saliente) si la wallet de ese
 * tenant está habilitada. Devuelve `true` si el mensaje puede seguir su
 * curso (no aplica la wallet, o aplica y había saldo) y `false` si hay que
 * bloquearlo (wallet habilitada mas sin saldo, o sin costo configurado --
 * fail-closed: es plata, no feature).
 *
 * @param {string} instanceId
 * @param {'inbound'|'outbound'} direction
 */
async function debitForMessageIfEnabled(instanceId, direction) {
    const ctx = await resolveWalletContext(instanceId);
    if (!ctx) return true; // no aplica -- no se cobra, no se bloquea

    const costCents = getCostPerMessageCents();
    if (costCents === null) {
        console.warn(`[YCloudWallet] Tenant ${ctx.tenantId} tiene la wallet habilitada pero YCLOUD_WALLET_COST_PER_MESSAGE_CENTS no está configurado -- se bloquea el mensaje (fail-closed, es plata).`);
        return false;
    }

    try {
        const { data, error } = await supabase.rpc('ycloud_wallet_debit', {
            p_tenant_id: ctx.tenantId,
            p_amount_cents: costCents,
            p_direction: direction
        });

        if (error) {
            logError(`[YCloudWallet] Error debitando wallet de ${ctx.tenantId}`, error);
            return false; // fail-closed ante error de la base también
        }

        const row = Array.isArray(data) ? data[0] : data;
        if (!row?.allowed) {
            console.warn(`[YCloudWallet] Tenant ${ctx.tenantId} sin saldo suficiente -- mensaje ${direction} bloqueado.`);
            return false;
        }

        maybeWarnLowBalance(ctx.tenantId, row.balance_cents, costCents);
        return true;
    } catch (e) {
        logError(`[YCloudWallet] Excepción debitando wallet de ${ctx.tenantId}`, e);
        return false;
    }
}

module.exports = { debitForMessageIfEnabled, resolveWalletContext, getCostPerMessageCents };
