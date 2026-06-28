require('dotenv').config();
const { supabase } = require('../services/supabaseClient');
const analysisService = require('../services/conversationAnalysisService');

async function test() {
    console.log('🧪 Iniciando Test del Módulo Predictivo ALEX IO...');
    
    // 1. Obtener un lead de prueba
    const { data: leads, error } = await supabase.from('leads').select('remote_jid, tenant_id').limit(1);
    
    if (error) {
        console.error('❌ Error seleccionando lead de prueba:', error.message);
        process.exit(1);
    }
    
    let remoteJid, tenantId;
    
    if (!leads || leads.length === 0) {
        console.log('⚠️ No se encontraron leads en la base de datos. Creando un lead y mensajes simulados...');
        remoteJid = '541151043050@s.whatsapp.net';
        tenantId = 'demo-testing';
        
        // Crear lead de prueba
        await supabase.from('leads').upsert({
            tenant_id: tenantId,
            remote_jid: remoteJid,
            name: 'Cliente Test Inmobiliario',
            temperature: 'WARM',
            updated_at: new Date().toISOString()
        });
        
        // Crear conversación simulada en messages
        const mockMessages = [
            { tenant_id: tenantId, remote_jid: remoteJid, direction: 'INBOUND', content: 'Hola, vi su anuncio del departamento en alquiler en Palermo. ¿Qué precio tiene y cuáles son los requisitos?' },
            { tenant_id: tenantId, remote_jid: remoteJid, direction: 'OUTBOUND', content: '¡Hola! Qué gusto saludarte. El departamento está en $800 USD mensuales. Los requisitos son garantía propietaria o seguro de caución y demostrar ingresos. ¿Te gustaría agendar una visita virtual o presencial?' },
            { tenant_id: tenantId, remote_jid: remoteJid, direction: 'INBOUND', content: 'Ah, el precio me parece bien y tengo seguro de caución. Pero me urge mudarme esta misma semana, ¿se podrá agendar una visita para mañana por la tarde?' }
        ];
        
        for (const msg of mockMessages) {
            await supabase.from('messages').insert({
                ...msg,
                message_type: 'text',
                created_at: new Date().toISOString()
            });
        }
        console.log('✅ Lead y mensajes simulados creados.');
    } else {
        remoteJid = leads[0].remote_jid;
        tenantId = leads[0].tenant_id;
        console.log(`📡 Usando lead real de prueba: ${remoteJid} (Tenant: ${tenantId})`);
    }
    
    // 2. Correr el servicio de análisis predictivo
    console.log(`🤖 Ejecutando análisis cognitivo con Gemini 2.0 Flash...`);
    try {
        const analysis = await analysisService.analyzeConversation(remoteJid, tenantId);
        
        if (analysis) {
            console.log('\n🎉 ¡ANÁLISIS COMPLETADO EXITOSAMENTE! 🎉');
            console.log(JSON.stringify(analysis, null, 2));
            
            // Verificar si se guardó en Supabase
            const { data: dbRecord } = await supabase
                .from('conversation_analyses')
                .select('*')
                .eq('remote_jid', remoteJid)
                .eq('tenant_id', tenantId)
                .single();
                
            if (dbRecord) {
                console.log('\n✅ Registro encontrado en la base de datos (conversation_analyses).');
            } else {
                console.error('\n❌ Error: El registro no se guardó en conversation_analyses.');
            }
        } else {
            console.error('❌ El análisis retornó nulo o falló.');
        }
    } catch (e) {
        console.error('❌ Excepción durante el test:', e.message);
    }
}

test();
