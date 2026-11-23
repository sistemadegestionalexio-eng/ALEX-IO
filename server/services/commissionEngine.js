'use strict';
/**
 * ALEX IO — Commission Engine
 * Handles automatic commission generation, refunds, and fraud checks.
 */

const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

const CLEARANCE_DAYS = 7; // Days before a commission becomes "approved"

// ─── CORE: Generate Commission from a Paid Invoice ───────────────────────────
async function generateCommission({ tenantId, invoiceId, subscriptionId, amount, currency = 'USD', billingProvider }) {
  try {
    // 1. Find active referral for this tenant
    const { data: referral, error: refErr } = await supabase
      .from('referrals')
      .select('id, partner_id, conversion_status')
      .eq('tenant_id', tenantId)
      .eq('conversion_status', 'paying')
      .single();

    if (refErr || !referral) {
      console.log(`[CommissionEngine] No active referral for tenant ${tenantId}`);
      return null;
    }

    // 2. Get partner commission rate
    const { data: partner, error: partErr } = await supabase
      .from('partners')
      .select('id, commission_rate, status')
      .eq('id', referral.partner_id)
      .single();

    if (partErr || !partner || partner.status !== 'active') {
      console.log(`[CommissionEngine] Partner inactive or not found for referral ${referral.id}`);
      return null;
    }

    // 3. Anti-fraud: check for duplicate invoice
    const { data: existing } = await supabase
      .from('commissions')
      .select('id')
      .eq('invoice_id', invoiceId)
      .single();

    if (existing) {
      console.warn(`[CommissionEngine] Duplicate invoice ${invoiceId} — skipping`);
      return null;
    }

    // 4. Calculate commission
    const commissionAmount = parseFloat(((amount * partner.commission_rate) / 100).toFixed(2));
    const billingPeriod = new Date().toISOString().slice(0, 7); // 'YYYY-MM'

    // 5. Insert commission (pending_clearance — approved after CLEARANCE_DAYS)
    const { data: commission, error: insertErr } = await supabase
      .from('commissions')
      .insert({
        partner_id: partner.id,
        tenant_id: tenantId,
        subscription_id: subscriptionId,
        invoice_id: invoiceId,
        billing_provider: billingProvider,
        amount,
        currency,
        commission_rate: partner.commission_rate,
        commission_amount: commissionAmount,
        status: 'pending_clearance',
        billing_period: billingPeriod,
      })
      .select()
      .single();

    if (insertErr) {
      console.error('[CommissionEngine] Insert error:', insertErr);
      return null;
    }

    // 6. Audit log
    await logAudit(partner.id, 'commission_generated', {
      commission_id: commission.id,
      invoice_id: invoiceId,
      amount: commissionAmount,
      currency,
    });

    console.log(`[CommissionEngine] ✅ Commission ${commission.id} created — $${commissionAmount} for partner ${partner.id}`);
    return commission;

  } catch (err) {
    console.error('[CommissionEngine] Unhandled error:', err);
    return null;
  }
}

// ─── Refund: Reverse a commission when invoice is refunded ───────────────────
async function reverseCommission({ invoiceId, reason = 'refund' }) {
  try {
    const { data: commission, error } = await supabase
      .from('commissions')
      .update({ status: 'refunded' })
      .eq('invoice_id', invoiceId)
      .neq('status', 'refunded')
      .select()
      .single();

    if (error || !commission) {
      console.log(`[CommissionEngine] No commission to reverse for invoice ${invoiceId}`);
      return null;
    }

    await logAudit(commission.partner_id, 'commission_reversed', { invoice_id: invoiceId, reason });
    console.log(`[CommissionEngine] 🔄 Commission reversed for invoice ${invoiceId}`);
    return commission;

  } catch (err) {
    console.error('[CommissionEngine] Reverse error:', err);
    return null;
  }
}

// ─── Churn: Stop future commissions when subscription is cancelled ────────────
async function handleChurn({ tenantId, subscriptionId }) {
  try {
    const { error } = await supabase
      .from('referrals')
      .update({ conversion_status: 'churned' })
      .eq('tenant_id', tenantId);

    if (error) throw error;

    console.log(`[CommissionEngine] 📉 Churn recorded for tenant ${tenantId}`);

    // Audit
    const { data: ref } = await supabase
      .from('referrals')
      .select('partner_id')
      .eq('tenant_id', tenantId)
      .single();

    if (ref?.partner_id) {
      await logAudit(ref.partner_id, 'subscription_churned', { tenant_id: tenantId, subscription_id: subscriptionId });
    }

  } catch (err) {
    console.error('[CommissionEngine] Churn error:', err);
  }
}

// ─── Mark referral as first-time paying customer ─────────────────────────────
async function markReferralConverted({ tenantId }) {
  try {
    const { error } = await supabase
      .from('referrals')
      .update({ conversion_status: 'paying', converted_at: new Date().toISOString() })
      .eq('tenant_id', tenantId)
      .eq('conversion_status', 'lead');

    if (!error) {
      console.log(`[CommissionEngine] ✅ Referral converted to paying for tenant ${tenantId}`);
    }
  } catch (err) {
    console.error('[CommissionEngine] Convert error:', err);
  }
}

// ─── Cron: Approve commissions past clearance window ─────────────────────────
async function approveClearedCommissions() {
  try {
    const clearDate = new Date();
    clearDate.setDate(clearDate.getDate() - CLEARANCE_DAYS);

    const { data, error } = await supabase
      .from('commissions')
      .update({ status: 'approved' })
      .eq('status', 'pending_clearance')
      .lt('created_at', clearDate.toISOString())
      .select();

    if (error) {
      console.error('[CommissionEngine] Approve cron error:', error);
      return { approved: 0, error: error.message };
    }

    if (data?.length > 0) {
      console.log(`[CommissionEngine] ✅ Approved ${data.length} cleared commissions`);
    }
    return { approved: data?.length || 0 };
  } catch (err) {
    console.error('[CommissionEngine] Approve cron error:', err);
    return { approved: 0, error: err.message };
  }
}

// ─── Helper: Audit Log ────────────────────────────────────────────────────────
// 18 nov 2026 (A18, tanda 1): este insert nunca chequeaba `error` --
// cada caller (generateCommission/reverseCommission/handleChurn) ya
// tiene su propio try/catch envolviendo la llamada a logAudit(), así
// que tirar acá alcanza para que el error real llegue a esos catches
// (que loguean el objeto `err` completo, no solo `.message`).
async function logAudit(partnerId, action, metadata = {}) {
  const { error } = await supabase
    .from('partner_audit_logs')
    .insert({ partner_id: partnerId, action, metadata });
  if (error) throw error;
}

module.exports = {
  generateCommission,
  reverseCommission,
  handleChurn,
  markReferralConverted,
  approveClearedCommissions,
};
