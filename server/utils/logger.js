const LOG_LEVEL = process.env.LOG_LEVEL || 'info';
const LEVELS = { debug: 0, info: 1, warn: 2, error: 3 };

function log(level, context, message, data = {}) {
  if (LEVELS[level] < LEVELS[LOG_LEVEL]) return;

  const entry = {
    ts: new Date().toISOString(),
    level,
    context,          // 'baileys' | 'meta' | 'billing' | 'auth' | etc.
    msg: message,
    worker: process.env.WORKER_ID || 'worker-01',
    env: process.env.NODE_ENV || 'production',
    ...data
  };

  // En producción: JSON puro para que Render lo indexe
  // En desarrollo: formato legible
  if (process.env.NODE_ENV === 'production') {
    console.log(JSON.stringify(entry));
  } else {
    console.log(`[${entry.ts}] [${level.toUpperCase()}] [${context}] ${message}`, Object.keys(data).length ? data : '');
  }
}

module.exports = {
  debug: (ctx, msg, data) => log('debug', ctx, msg, data),
  info:  (ctx, msg, data) => log('info',  ctx, msg, data),
  warn:  (ctx, msg, data) => log('warn',  ctx, msg, data),
  error: (ctx, msg, data) => log('error', ctx, msg, data),
  // Aliases for compatibility with the rest of the app:
  logInfo: (msg, data) => log('info', 'system', msg, data),
  logError: (msg, data) => log('error', 'system', msg, data),
  logWarn: (msg, data) => log('warn', 'system', msg, data),
};
