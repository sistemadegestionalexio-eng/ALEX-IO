const http = require('http');

const PORT = 3000;
const HOST = 'localhost';

const astropayPayload = JSON.stringify({
    merchant_invoice_id: "ALEXIO_c7b3d8e0-5e0b-4b0f-8b3a-3b9f4b3d3b3d_pro_1234567890",
    status: "APPROVED",
    amount: 49,
    metadata: {
        tenant_id: "c7b3d8e0-5e0b-4b0f-8b3a-3b9f4b3d3b3d",
        plan: "pro"
    }
});

const binancePayload = JSON.stringify({
    bizType: "PAY",
    bizStatus: "PAY_SUCCESS",
    bizId: "1234567890123456",
    data: JSON.stringify({
        merchantTradeNo: "ALEXIO_c7b3d8e0_pro_1234567890",
        orderAmount: "49.00",
        currency: "USDT",
        buyer: {
            referenceBuyerId: "c7b3d8e0-5e0b-4b0f-8b3a-3b9f4b3d3b3d"
        }
    })
});

function sendPostRequest(path, payload, headers = {}) {
    return new Promise((resolve, reject) => {
        const options = {
            hostname: HOST,
            port: PORT,
            path: path,
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(payload),
                ...headers
            }
        };

        const req = http.request(options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => resolve({ status: res.statusCode, data }));
        });

        req.on('error', error => reject(error));
        req.write(payload);
        req.end();
    });
}

async function runTests() {
    console.log('🚀 Iniciando pruebas de Webhooks de Pagos...');

    try {
        console.log('\n💳 Prueba 1: AstroPay Webhook');
        const astroRes = await sendPostRequest('/api/payments/astropay/webhook', astropayPayload);
        console.log(`[AstroPay] Status Code: ${astroRes.status}`);
        console.log(`[AstroPay] Respuesta: ${astroRes.data}`);
        
        console.log('\n🪙 Prueba 2: Binance Pay Webhook');
        const binanceRes = await sendPostRequest('/api/payments/binance/webhook', binancePayload);
        console.log(`[Binance] Status Code: ${binanceRes.status}`);
        console.log(`[Binance] Respuesta: ${binanceRes.data}`);

    } catch (e) {
        if (e.code === 'ECONNREFUSED') {
            console.error('\n❌ ERROR: El servidor local no está corriendo en el puerto 3000. Inicia "npm run dev" en la carpeta server primero.');
        } else {
            console.error('\n❌ Error desconocido:', e);
        }
    }
}

runTests();
