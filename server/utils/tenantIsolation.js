const { createClient } = require('@supabase/supabase-js');

class TenantIsolationManager {
  constructor() {
    this.instances = new Map();      // tenantId -> { sock, status, restarts, lastError }
    this.maxRestarts = 3;            // máximo 3 reinicios automáticos por instancia
    this.restartDelay = 5000;        // esperar 5 segundos antes de reiniciar
  }

  /**
   * Registrar una instancia Baileys con aislamiento
   * Envuelve la creación en try/catch para que un fallo no afecte otras instancias
   */
  async registerInstance(tenantId, initFn) {
    try {
      const instance = await initFn();
      this.instances.set(tenantId, {
        instance,
        status: 'active',
        restarts: 0,
        lastError: null,
        startedAt: new Date()
      });
      console.log(`[Isolation] ✅ Instancia registrada: ${tenantId}`);
      return instance;
    } catch (error) {
      console.error(`[Isolation] ❌ Error al registrar instancia ${tenantId}:`, error.message);
      this.instances.set(tenantId, {
        instance: null,
        status: 'error',
        restarts: 0,
        lastError: error.message,
        startedAt: new Date()
      });
      // NO propagar el error — solo registrarlo
      await this.notifyError(tenantId, error);
    }
  }

  /**
   * Reinicio automático con límite de intentos
   */
  async handleCrash(tenantId, error, initFn) {
    const record = this.instances.get(tenantId);
    if (!record) return;

    record.lastError = error.message;
    record.status = 'crashed';

    if (record.restarts >= this.maxRestarts) {
      console.error(`[Isolation] 🚨 ${tenantId} excedió ${this.maxRestarts} reinicios. Suspendiendo.`);
      record.status = 'suspended';
      await this.notifyError(tenantId, error, true); // true = crítico
      return;
    }

    record.restarts++;
    console.log(`[Isolation] 🔄 Reiniciando ${tenantId} (intento ${record.restarts}/${this.maxRestarts})...`);

    await new Promise(resolve => setTimeout(resolve, this.restartDelay * record.restarts));

    try {
      const newInstance = await initFn();
      record.instance = newInstance;
      record.status = 'active';
      console.log(`[Isolation] ✅ ${tenantId} reiniciado exitosamente`);
    } catch (retryError) {
      await this.handleCrash(tenantId, retryError, initFn);
    }
  }

  /**
   * Estado de todas las instancias — usado por el health endpoint
   */
  getStatus() {
    const result = {};
    for (const [tenantId, record] of this.instances) {
      result[tenantId] = {
        status: record.status,
        restarts: record.restarts,
        lastError: record.lastError,
        uptime: record.startedAt ? Math.floor((Date.now() - record.startedAt.getTime()) / 1000) : 0
      };
    }
    return result;
  }

  async notifyError(tenantId, error, critical = false) {
    // Registrar en Supabase para que el SuperAdmin lo vea
    //
    // 18 nov 2026 (A19): el catch de abajo nunca podía correr -- .insert()
    // de Supabase resuelve con {error}, no rechaza la promesa, ante un
    // error de Postgrest. Esta es la vía por la que SuperAdmin se entera
    // de un error de tenant -- que falle en silencio deja a SuperAdmin
    // creyendo que no hubo errores cuando sí los hubo. Se sigue sin tirar
    // (es best-effort, no debe afectar la recuperación real del bot),
    // pero ahora se detecta y se loguea con detalle completo.
    try {
      const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
      const { error: insertErr } = await supabase.from('bot_error_logs').insert({
        tenant_id: tenantId,
        error_message: error.message,
        error_stack: error.stack?.substring(0, 500),
        critical,
        worker_id: process.env.WORKER_ID || 'worker-01'
      });
      if (insertErr) throw insertErr;
    } catch (e) {
      console.error('[Isolation] No se pudo registrar el error en Supabase:', {
        message: e?.message, code: e?.code, details: e?.details, hint: e?.hint,
        tenantId, critical
      });
    }
  }
}

module.exports = new TenantIsolationManager();
