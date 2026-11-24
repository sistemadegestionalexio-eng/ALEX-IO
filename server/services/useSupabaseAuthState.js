const baileys = require('@whiskeysockets/baileys');
const { initAuthCreds, BufferJSON } = baileys;
const { encryptState, unwrap } = require('../utils/authStateCrypto');

/**
 * useSupabaseAuthState
 * Custom Baileys state manager that connects directly to PostgreSQL via Supabase.
 * Solves Render's ephemeral disk wipe by persisting cryptographic keys in `whatsapp_auth_state`.
 */
module.exports = async function useSupabaseAuthState(instanceId, supabase) {
    const tableName = 'whatsapp_auth_state';
    let isTableAvailable = true;
    let warnedTableMissing = false;
    const memoryStoreMap = global.__waAuthStateFallback || new Map();
    global.__waAuthStateFallback = memoryStoreMap;

    const getMemoryStore = () => {
        if (!memoryStoreMap.has(instanceId)) {
            memoryStoreMap.set(instanceId, new Map());
        }
        return memoryStoreMap.get(instanceId);
    };

    const isSchemaMissingError = (error) => {
        const msg = String(error?.message || '').toLowerCase();
        return msg.includes('could not find the table')
            || msg.includes('schema cache')
            || msg.includes('relation')
            || msg.includes('does not exist');
    };

    const markTableUnavailable = (error, operation) => {
        isTableAvailable = false;
        if (!warnedTableMissing) {
            warnedTableMissing = true;
            console.warn(`[AuthState] Tabla ${tableName} no disponible. Fallback en memoria para ${instanceId}. (${operation})`);
            if (error?.message) console.warn(`[AuthState] Detalle: ${error.message}`);
        }
    };

    const writeData = async (data, keyName) => {
        if (!isTableAvailable) {
            getMemoryStore().set(keyName, data);
            return;
        }
        try {
            const dataString = JSON.stringify(data, BufferJSON.replacer);

            const { error } = await supabase.from(tableName).upsert({
                instance_id: instanceId,
                key_name: keyName,
                data: encryptState(JSON.parse(dataString)), // cifrado en reposo (inerte sin AUTH_STATE_KEY)
                updated_at: new Date().toISOString()
            }, { onConflict: 'instance_id, key_name' });

            if (error) throw error;
        } catch (error) {
            if (isSchemaMissingError(error)) return markTableUnavailable(error, `write:${keyName}`);
            console.error(`[AuthState] Error writing ${keyName} to Supabase:`, error.message);
        }
    };

    const readData = async (keyName) => {
        if (!isTableAvailable) {
            return getMemoryStore().get(keyName) || null;
        }
        try {
            const { data, error } = await supabase
                .from(tableName)
                .select('data')
                .eq('instance_id', instanceId)
                .eq('key_name', keyName)
                .single();

            if (error && error.code !== 'PGRST116') { // PGRST116 is 'not found'
                throw error;
            }

            if (data && data.data) {
                const dataString = JSON.stringify(unwrap(data.data));
                return JSON.parse(dataString, BufferJSON.reviver);
            }
            return null;
        } catch (error) {
            if (isSchemaMissingError(error)) {
                markTableUnavailable(error, `read:${keyName}`);
                return getMemoryStore().get(keyName) || null;
            }
            console.error(`[AuthState] Error reading ${keyName} from Supabase:`, error.message);
            return null;
        }
    };

    const removeData = async (keyName) => {
        if (!isTableAvailable) {
            getMemoryStore().delete(keyName);
            return;
        }
        try {
            await supabase.from(tableName).delete()
                .eq('instance_id', instanceId)
                .eq('key_name', keyName);
        } catch (error) {
            if (isSchemaMissingError(error)) return markTableUnavailable(error, `delete:${keyName}`);
            console.error(`[AuthState] Error deleting ${keyName} from Supabase:`, error.message);
        }
    };

    const clearState = async () => {
        if (!isTableAvailable) {
            getMemoryStore().clear();
            return;
        }
        try {
            await supabase.from(tableName).delete().eq('instance_id', instanceId);
        } catch (error) {
            if (isSchemaMissingError(error)) return markTableUnavailable(error, 'clear');
            console.error(`[AuthState] Error clearing state for ${instanceId}:`, error.message);
        }
    };

    // Load initial Creds (like local creds.json)
    const credsData = await readData('creds');
    let creds = credsData || initAuthCreds();
    if (!credsData && !isTableAvailable) {
        getMemoryStore().set('creds', creds);
    }

    return {
        state: {
            creds,
            keys: {
                get: async (type, ids) => {
                    const data = {};
                    
                    // Bulk load from Supabase to prevent connection pool exhaustion
                    if (isTableAvailable && ids.length > 0) {
                        try {
                            const keyNames = ids.map(id => `${type}-${id}`);
                            const { data: results, error } = await supabase
                                .from(tableName)
                                .select('key_name, data')
                                .eq('instance_id', instanceId)
                                .in('key_name', keyNames);
                            
                            if (!error && results) {
                                // Create lookup map
                                const fetchedMap = new Map();
                                results.forEach(row => {
                                    if (row.data) {
                                        const parsed = JSON.parse(JSON.stringify(unwrap(row.data)), BufferJSON.reviver);
                                        fetchedMap.set(row.key_name, parsed);
                                    }
                                });

                                // Assign back to requested IDs
                                for (const id of ids) {
                                    const keyName = `${type}-${id}`;
                                    let value = fetchedMap.get(keyName) || null;
                                    if (type === 'app-state-sync-key' && value) {
                                        value = baileys.proto.Message.AppStateSyncKeyData.fromObject(value);
                                    }
                                    data[id] = value;
                                }
                                return data;
                            }
                        } catch (e) {
                            console.warn(`[AuthState] Bulk read error for ${type}, falling back to single reads:`, e.message);
                        }
                    }

                    // Fallback to memory or single reads if bulk fails
                    await Promise.all(
                        ids.map(async id => {
                            let value = await readData(`${type}-${id}`);
                            if (type === 'app-state-sync-key' && value) {
                                value = baileys.proto.Message.AppStateSyncKeyData.fromObject(value);
                            }
                            data[id] = value;
                        })
                    );
                    return data;
                },
                set: async (data) => {
                    const writeRows = [];
                    const deleteKeys = [];
                    const memStore = getMemoryStore();

                    for (const category in data) {
                        for (const id in data[category]) {
                            const value = data[category][id];
                            const keyName = `${category}-${id}`;
                            if (value) {
                                if (!isTableAvailable) {
                                    memStore.set(keyName, value);
                                } else {
                                    writeRows.push({
                                        instance_id: instanceId,
                                        key_name: keyName,
                                        data: encryptState(JSON.parse(JSON.stringify(value, BufferJSON.replacer))),
                                        updated_at: new Date().toISOString()
                                    });
                                }
                            } else {
                                if (!isTableAvailable) {
                                    memStore.delete(keyName);
                                } else {
                                    deleteKeys.push(keyName);
                                }
                            }
                        }
                    }

                    if (isTableAvailable) {
                        const bulkTasks = [];
                        if (writeRows.length > 0) {
                            bulkTasks.push(
                                supabase.from(tableName).upsert(writeRows, { onConflict: 'instance_id, key_name' })
                                .then(({ error }) => {
                                    if (error) {
                                        if (isSchemaMissingError(error)) markTableUnavailable(error, 'bulk-upsert');
                                        else console.error(`[AuthState] Bulk write error:`, error.message);
                                    }
                                })
                            );
                        }
                        if (deleteKeys.length > 0) {
                            // Split into chunks of 100 just in case
                            for (let i = 0; i < deleteKeys.length; i += 100) {
                                const chunk = deleteKeys.slice(i, i + 100);
                                bulkTasks.push(
                                    supabase.from(tableName).delete()
                                    .eq('instance_id', instanceId)
                                    .in('key_name', chunk)
                                    .then(({ error }) => {
                                        if (error) {
                                            if (isSchemaMissingError(error)) markTableUnavailable(error, 'bulk-delete');
                                            else console.error(`[AuthState] Bulk delete error:`, error.message);
                                        }
                                    })
                                );
                            }
                        }
                        if (bulkTasks.length > 0) {
                            await Promise.all(bulkTasks);
                        }
                    }
                }
            }
        },
        saveCreds: () => writeData(creds, 'creds'),
        clearState
    };
};
