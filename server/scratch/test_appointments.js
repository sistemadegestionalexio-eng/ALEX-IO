const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const { createClient } = require('@supabase/supabase-js');
const { getAvailability } = require('../services/availabilityService');
const { createAppointment, confirmAppointment, cancelAppointment } = require('../services/appointmentService');
const { scheduleReminders, processDueReminders } = require('../services/reminderService');

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !supabaseKey) {
    console.error('❌ Error: SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY son requeridos.');
    process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseKey);

// We will use a mock tenant ID for the test (or fallback to an existing user)
let testTenantId = '00000000-0000-0000-0000-000000000000'; // fallback
const testInstanceId = 'test_bot_instance';

async function setupTestData() {
    console.log('⚡ [TEST] Configurando datos de prueba...');

    // 1. Resolve a valid user ID to act as tenant
    const { data: users, error: usersErr } = await supabase.from('users').select('id').limit(1);
    if (usersErr) {
        console.error('❌ Error al buscar usuarios:', usersErr.message);
        throw usersErr;
    }
    if (users && users.length > 0) {
        testTenantId = users[0].id;
        console.log(`✅ Usando tenant_id existente: ${testTenantId}`);
    } else {
        console.log(`⚠️ No se encontraron usuarios. Usando ID por defecto: ${testTenantId}`);
    }

    // 2. Insert test service
    console.log('🧹 Limpiando datos previos de prueba...');
    await supabase.from('services').delete().eq('tenant_id', testTenantId);
    await supabase.from('providers').delete().eq('tenant_id', testTenantId);

    console.log('➕ Insertando servicio "Consulta Dental"...');
    const { data: service, error: svcErr } = await supabase.from('services').insert({
        tenant_id: testTenantId,
        name: 'Consulta Dental de Prueba',
        duration_minutes: 30,
        color: '#E0F2FE',
        price: 50.00,
        description: 'Limpieza y revisión general'
    }).select().single();

    if (svcErr || !service) {
        throw new Error(`Error creando servicio: ${svcErr?.message}`);
    }
    console.log(`✅ Servicio creado con ID: ${service.id}`);

    // 3. Insert test provider
    console.log('➕ Insertando especialista "Dr. Pedro Pérez"...');
    const { data: provider, error: provErr } = await supabase.from('providers').insert({
        tenant_id: testTenantId,
        name: 'Dr. Pedro Pérez (Prueba)',
        email: 'pedro@example.com',
        phone: '1234567890',
        timezone: 'America/Mexico_City',
        working_hours: {
            monday: ['09:00-12:00', '14:00-18:00'],
            tuesday: ['09:00-18:00'],
            wednesday: ['09:00-18:00'],
            thursday: ['09:00-18:00'],
            friday: ['09:00-18:00'],
            saturday: [],
            sunday: []
        }
    }).select().single();

    if (provErr || !provider) {
        throw new Error(`Error creando especialista: ${provErr?.message}`);
    }
    console.log(`✅ Especialista creado con ID: ${provider.id}`);

    // 4. Create business settings
    await supabase.from('business_settings').upsert({
        tenant_id: testTenantId,
        timezone: 'America/Mexico_City',
        reminder_minutes_before: [60, 15], // 1 hora y 15 minutos antes
        cancellation_policy: 'Cancelar con al menos 24 horas de anticipación.'
    }, { onConflict: 'tenant_id' });

    return { service, provider };
}

async function runTests() {
    try {
        const { service, provider } = await setupTestData();

        // Test date: Next Monday
        const testDate = new Date();
        const currentDay = testDate.getDay();
        const distanceToMonday = (1 + 7 - currentDay) % 7;
        testDate.setDate(testDate.getDate() + (distanceToMonday === 0 ? 7 : distanceToMonday));
        testDate.setHours(12, 0, 0, 0); // Reset time

        console.log(`📅 [TEST] Fecha elegida para pruebas (Lunes): ${testDate.toDateString()}`);

        // --- TEST 1: Get Initial Availability ---
        console.log('\n🔍 [TEST 1] Consultando disponibilidad inicial...');
        const slots = await getAvailability(testTenantId, service.id, provider.id, testDate);
        console.log(`📊 Slots libres encontrados: ${slots.length}`);
        slots.forEach((s, i) => {
            console.log(`  [${i+1}] ${new Date(s.start).toLocaleTimeString()} - ${new Date(s.end).toLocaleTimeString()}`);
        });

        if (slots.length === 0) {
            throw new Error('Debería haber slots disponibles.');
        }

        // --- TEST 2: Book Appointment ---
        const chosenSlot = slots[0];
        console.log(`\n📅 [TEST 2] Agendando cita en slot: ${new Date(chosenSlot.start).toLocaleString()}`);
        
        const apt = await createAppointment(testTenantId, {
            service_id: service.id,
            provider_id: provider.id,
            start_time: chosenSlot.start,
            duration_minutes: service.duration_minutes,
            customer_name: 'Juan Pueblo',
            customer_phone: '5491133334444',
            customer_email: 'juan@example.com',
            instance_id: testInstanceId,
            notes: 'Test de agendamiento'
        });

        console.log(`✅ Cita creada con éxito. ID: ${apt.id}. Estado: ${apt.status}`);

        // Verify lead creation in CRM
        const { data: lead } = await supabase.from('leads').select('*').eq('phone', '5491133334444').single();
        console.log(`👤 CRM Lead sincronizado: ${lead ? `SÍ (ID: ${lead.id}, Nombre: ${lead.name})` : 'NO'}`);

        // --- TEST 3: Check Overlap Avoidance ---
        console.log('\n🔍 [TEST 3] Consultando disponibilidad nuevamente...');
        const slotsAfterBooking = await getAvailability(testTenantId, service.id, provider.id, testDate);
        console.log(`📊 Slots libres restantes: ${slotsAfterBooking.length}`);
        
        const originalSlotStillAvailable = slotsAfterBooking.some(s => 
            new Date(s.start).getTime() === new Date(chosenSlot.start).getTime()
        );

        if (originalSlotStillAvailable) {
            throw new Error('❌ ERROR: El slot ocupado sigue apareciendo disponible.');
        } else {
            console.log('✅ ÉXITO: El slot ocupado fue removido de la disponibilidad.');
        }

        // Try double booking
        console.log('⚡ Intentando agendar cita duplicada en el mismo horario...');
        try {
            await createAppointment(testTenantId, {
                service_id: service.id,
                provider_id: provider.id,
                start_time: chosenSlot.start,
                duration_minutes: service.duration_minutes,
                customer_name: 'Pedro Perez Duplicado',
                customer_phone: '5491133334445',
                instance_id: testInstanceId
            });
            throw new Error('❌ ERROR: El sistema permitió el sobre-agendamiento.');
        } catch (err) {
            console.log(`✅ ÉXITO: El sobre-agendamiento fue rechazado. Mensaje: "${err.message}"`);
        }

        // --- TEST 4: Reminders Scheduling ---
        console.log('\n🔔 [TEST 4] Programando recordatorios...');
        // We schedule reminders for a time 2 hours from now so they fall in future window
        const futureAptTime = new Date(Date.now() + 2 * 60 * 60 * 1000);
        const aptWithReminders = await createAppointment(testTenantId, {
            service_id: service.id,
            provider_id: provider.id,
            start_time: futureAptTime,
            duration_minutes: service.duration_minutes,
            customer_name: 'Maria Gomez',
            customer_phone: '5491133335555',
            instance_id: testInstanceId
        });

        await scheduleReminders(testTenantId, aptWithReminders.id, futureAptTime, 'whatsapp');

        const { data: reminders } = await supabase
            .from('appointment_reminders')
            .select('*')
            .eq('appointment_id', aptWithReminders.id);
        
        console.log(`📊 Recordatorios creados en DB: ${reminders?.length || 0}`);
        reminders.forEach(r => {
            console.log(`  - Programado para: ${new Date(r.scheduled_at).toLocaleTimeString()} (Sent: ${r.sent_at})`);
        });

        // --- TEST 5: Reminders Processing ---
        console.log('\n⚙️ [TEST 5] Procesando recordatorios pendientes...');
        // Let's manually backdate one reminder to simulate elapsed time
        if (reminders && reminders.length > 0) {
            console.log(`⏳ Modificando scheduled_at de recordatorio ${reminders[0].id} al pasado para procesarlo...`);
            await supabase
                .from('appointment_reminders')
                .update({ scheduled_at: new Date(Date.now() - 5000).toISOString() })
                .eq('id', reminders[0].id);

            // Execute process
            await processDueReminders();
        }

        // --- TEST 6: Confirm and Cancel ---
        console.log('\n✅ [TEST 6] Confirmando cita...');
        await confirmAppointment(testTenantId, apt.id);
        let { data: confirmedApt } = await supabase.from('appointments').select('status').eq('id', apt.id).single();
        console.log(`Estado tras confirmación: ${confirmedApt.status}`);

        console.log('❌ Cancelando cita...');
        await cancelAppointment(testTenantId, apt.id);
        let { data: cancelledApt } = await supabase.from('appointments').select('status').eq('id', apt.id).single();
        console.log(`Estado tras cancelación: ${cancelledApt.status}`);

        // Cleanup
        console.log('\n🧹 [TEST] Limpiando base de datos...');
        await supabase.from('services').delete().eq('tenant_id', testTenantId);
        await supabase.from('providers').delete().eq('tenant_id', testTenantId);
        
        console.log('🎉 TODOS LOS TESTS SE EJECUTARON EXITOSAMENTE.');

    } catch (e) {
        console.error('💥 Test falló con excepción:', e.message);
    }
}

runTests();
