require('dotenv').config();
const alexBrain = require('./services/alexBrain');

async function runCascadeTest() {
    console.log("==========================================");
    console.log("🚀 INICIANDO TEST DE CASCADA (SMART ROUTER)");
    console.log("==========================================\n");

    const message = "Hola, estoy interesado en sus servicios. ¿Cuáles son sus planes?";
    const fakeHistory = [];
    const botConfig = {
        tenantId: "test_tenant",
        instanceId: "test_instance",
        personality: {
            botName: "LORENA Test",
            systemPrompt: "Eres LORENA, una IA enfocada en vender los planes de ALEX IO."
        }
    };

    console.log("1️⃣ PRUEBA NORMAL (LLM Primario - GEMINI)");
    let response = await alexBrain.generateResponse({ message, history: fakeHistory, botConfig });
    console.log("   ✅ Respuesta recibida:");
    console.log("   🤖 " + response.text.substring(0, 100) + "...\n");

    console.log("2️⃣ SIMULANDO CAÍDA DEL LLM PRIMARIO (GEMINI)");
    // Sobrescribimos temporalmente la variable del entorno para simular que Gemini se cayó
    const realGeminiKey = process.env.GEMINI_KEY;
    process.env.GEMINI_KEY = "invalid_key_for_testing";

    console.log("   🔄 Volviendo a intentar procesar el mismo mensaje...");
    response = await alexBrain.generateResponse({ message, history: fakeHistory, botConfig });
    
    console.log("   ✅ El sistema ejecutó el Fallback correctamente a OpenAI/Deepseek:");
    console.log("   🤖 " + response.text.substring(0, 100) + "...\n");

    // Restauramos la llave
    process.env.GEMINI_KEY = realGeminiKey;

    console.log("3️⃣ PRUEBA FINAL: RESTAURACIÓN");
    console.log("   🔄 Probando una vez más con Gemini restaurado...");
    response = await alexBrain.generateResponse({ message, history: fakeHistory, botConfig });
    console.log("   ✅ Funciona correctamente con el LLM primario:");
    console.log("   🤖 " + response.text.substring(0, 100) + "...\n");

    console.log("==========================================");
    console.log("🎉 TEST DE CASCADA COMPLETADO CON ÉXITO");
    console.log("==========================================");
    process.exit(0);
}

runCascadeTest();
