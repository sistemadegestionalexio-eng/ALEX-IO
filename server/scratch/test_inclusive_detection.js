require('dotenv').config();
const { supabase } = require('../services/supabaseClient');
const inclusiveService = require('../services/inclusiveProfileService');

async function test() {
    console.log('🧪 Iniciando Test del Módulo ALEX Inclusive...');

    const userIdentifier = 'test_senior_user_123';
    const tenantId = 'demo-testing';

    // 1. Limpiar perfil previo si existe
    if (supabase) {
        try {
            await supabase
                .from('user_accessibility_profiles')
                .delete()
                .eq('user_identifier', userIdentifier)
                .eq('tenant_id', tenantId);
            console.log('🧹 Perfiles anteriores de prueba eliminados.');
        } catch (e) {
            // Ignorar
        }
    }

    // 2. Simular 3 interacciones con mensajes extremadamente cortos y con typos (patrón senior)
    const messages = [
        { msg: 'si', delay: 50 },
        { msg: 'no', delay: 55 },
        { msg: 'ok', delay: 60 }
    ];

    console.log('\n🤖 Simulando mensajes cortos consecutivos de adulto mayor...');
    let profile = null;
    const history = [];

    for (let i = 0; i < messages.length; i++) {
        const item = messages[i];
        console.log(`💬 Enviando mensaje ${i + 1}: "${item.msg}" (tiempo de respuesta simulado: ${item.delay}s)`);
        
        profile = await inclusiveService.analyzeAndUpdateProfile({
            userIdentifier,
            tenantId,
            message: item.msg,
            responseTimeSec: item.delay,
            previousMessages: [...history]
        });
        
        history.push(item.msg);
    }

    console.log('\n📊 Estado final del perfil detectado:');
    console.log(`- Tipo de Perfil: ${profile.profile_type}`);
    console.log(`- Confianza de Detección: ${(profile.detection_confidence * 100).toFixed(0)}%`);
    console.log(`- Multiplicador de Fuente: ${profile.font_size_multiplier}x`);
    console.log(`- Alto Contraste: ${profile.high_contrast}`);
    console.log(`- Lenguaje Simplificado: ${profile.simplified_language}`);

    if (profile.profile_type === 'senior_dual') {
        console.log('✅ ÉXITO: Perfil senior_dual activado automáticamente.');
    } else {
        console.error('❌ ERROR: El perfil no se clasificó como senior_dual.');
    }

    // 3. Probar la adaptación de la respuesta
    console.log('\n📝 Probando adaptación de respuesta del bot...');
    const originalReply = 'Hola! Entendido perfectamente. Para continuar, ¿desea agendar una cita para conocer más detalles sobre el plan empresarial o prefiere que le enviemos la cotización detallada por correo electrónico? Avíseme.';
    
    console.log(`Original: "${originalReply}"`);
    const adapted = inclusiveService.adaptResponse(originalReply, profile);

    console.log('\n✨ Adaptada:');
    console.log(`- Texto Adaptado: "${adapted.text}"`);
    console.log(`- Quick Replies (Botones):`, adapted.quickReplies);
    console.log(`- Datos de Accesibilidad:`, JSON.stringify(adapted.accessibility, null, 2));

    // Validar características de accesibilidad adaptadas
    if (adapted.text.length < originalReply.length && adapted.quickReplies.length > 0) {
        console.log('✅ ÉXITO: La respuesta fue acortada y se generaron botones de respuesta rápida.');
    } else {
        console.error('❌ ERROR: La respuesta no se adaptó correctamente.');
    }
}

test();
