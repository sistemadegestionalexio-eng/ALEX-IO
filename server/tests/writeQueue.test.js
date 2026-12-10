/**
 * tests/writeQueue.test.js — 10 dic 2026, Fase 2 del watchdog de Supabase.
 * Cubre la cola local de INSERTs pendientes (writeQueue.js): orden,
 * detenerse en el primer fallo al reproducir, y que el archivo quede con
 * exactamente lo que no se pudo reproducir todavía.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

function freshWriteQueue(queuePath) {
    process.env.DB_FAILOVER_QUEUE_PATH = queuePath;
    const full = require.resolve(path.join(__dirname, '..', 'services/writeQueue.js'));
    delete require.cache[full];
    return require(full);
}

function tempQueuePath() {
    return path.join(os.tmpdir(), `write-queue-test-${Date.now()}-${Math.random().toString(36).slice(2)}.jsonl`);
}

test('enqueue + size -- cuenta lo encolado sin tocar nada hasta que se drena', () => {
    const queuePath = tempQueuePath();
    const writeQueue = freshWriteQueue(queuePath);
    try {
        assert.equal(writeQueue.size(), 0);
        writeQueue.enqueue({ table: 'messages', row: { id: 1 } });
        writeQueue.enqueue({ table: 'messages', row: { id: 2 } });
        assert.equal(writeQueue.size(), 2);
    } finally {
        fs.rmSync(queuePath, { force: true });
    }
});

test('drain -- reproduce todo en orden y vacía el archivo si todo sale bien', async () => {
    const queuePath = tempQueuePath();
    const writeQueue = freshWriteQueue(queuePath);
    try {
        writeQueue.enqueue({ table: 'messages', row: { id: 1 } });
        writeQueue.enqueue({ table: 'messages', row: { id: 2 } });
        writeQueue.enqueue({ table: 'leads', row: { id: 3 } });

        const replayedOrder = [];
        const result = await writeQueue.drain(async (entry) => {
            replayedOrder.push(entry);
            return { error: null };
        });

        assert.deepEqual(replayedOrder.map((e) => e.row.id), [1, 2, 3], 'debe reproducir en el mismo orden en que se encoló');
        assert.deepEqual(result, { replayed: 3, remaining: 0, failed: false });
        assert.equal(writeQueue.size(), 0, 'el archivo debe quedar vacío');
    } finally {
        fs.rmSync(queuePath, { force: true });
    }
});

test('drain -- se detiene en el primer fallo y deja en el archivo SOLO lo no reproducido, en orden', async () => {
    const queuePath = tempQueuePath();
    const writeQueue = freshWriteQueue(queuePath);
    try {
        writeQueue.enqueue({ table: 'messages', row: { id: 1 } });
        writeQueue.enqueue({ table: 'messages', row: { id: 2 } }); // esta falla
        writeQueue.enqueue({ table: 'messages', row: { id: 3 } });

        const result = await writeQueue.drain(async (entry) => {
            if (entry.row.id === 2) return { error: { message: 'still down' } };
            return { error: null };
        });

        assert.deepEqual(result, { replayed: 1, remaining: 2, failed: true });
        assert.equal(writeQueue.size(), 2, 'deben quedar los 2 no reproducidos (el que falló y el que venía después)');

        // Si ahora sí funciona, un segundo drain termina de vaciarla -- en orden.
        const secondAttemptOrder = [];
        const result2 = await writeQueue.drain(async (entry) => {
            secondAttemptOrder.push(entry.row.id);
            return { error: null };
        });
        assert.deepEqual(secondAttemptOrder, [2, 3]);
        assert.deepEqual(result2, { replayed: 2, remaining: 0, failed: false });
        assert.equal(writeQueue.size(), 0);
    } finally {
        fs.rmSync(queuePath, { force: true });
    }
});

test('drain -- una excepción al reproducir se trata igual que un error (se detiene, no se pierde la entrada)', async () => {
    const queuePath = tempQueuePath();
    const writeQueue = freshWriteQueue(queuePath);
    try {
        writeQueue.enqueue({ table: 'messages', row: { id: 1 } });

        const result = await writeQueue.drain(async () => { throw new Error('red caída'); });

        assert.deepEqual(result, { replayed: 0, remaining: 1, failed: true });
        assert.equal(writeQueue.size(), 1);
    } finally {
        fs.rmSync(queuePath, { force: true });
    }
});

test('drain -- sobre una cola vacía no hace nada raro', async () => {
    const queuePath = tempQueuePath();
    const writeQueue = freshWriteQueue(queuePath);
    try {
        const result = await writeQueue.drain(async () => ({ error: null }));
        assert.deepEqual(result, { replayed: 0, remaining: 0, failed: false });
    } finally {
        fs.rmSync(queuePath, { force: true });
    }
});
