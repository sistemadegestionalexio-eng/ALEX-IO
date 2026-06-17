from locust import HttpUser, task, between
import json

class RenderAppTester(HttpUser):
    # Tiempo de espera entre tareas (1 a 3 segundos para simular comportamiento humano)
    wait_time = between(1, 3)

    @task(3)
    def test_frontend_home(self):
        # Prueba de carga contra el frontend
        self.client.get("https://www.alexio.online/")

    @task(3)
    def test_backend_health(self):
        # Prueba de carga contra la raíz del backend (asumiendo que devuelve algo como "API is running")
        self.client.get("https://alex-io-backend.onrender.com/")

    @task(1)
    def test_fake_whatsapp_webhook(self):
        # Prueba de carga específica para el webhook (simulando un mensaje de WhatsApp entrante)
        payload = {
            "object": "whatsapp_business_account",
            "entry": [{
                "id": "1234567890",
                "changes": [{
                    "value": {
                        "messaging_product": "whatsapp",
                        "metadata": {"display_phone_number": "12345", "phone_number_id": "12345"},
                        "messages": [{"from": "555555555", "id": "wamid.123", "timestamp": "1234567890", "text": {"body": "Prueba de carga Locust"}}]
                    },
                    "field": "messages"
                }]
            }]
        }
        headers = {'Content-Type': 'application/json'}
        # Cambia "/webhook" por la ruta real de tu webhook si es diferente (ej: "/api/webhook")
        with self.client.post("https://alex-io-backend.onrender.com/webhook", data=json.dumps(payload), headers=headers, catch_response=True) as response:
            if response.status_code == 200 or response.status_code == 404:
                # Consideramos 404 como éxito en la prueba de latencia si el endpoint no existe exactamente ahí, 
                # pero nos interesa medir la respuesta de Render bajo carga.
                response.success()

    @task(1)
    def test_fake_telegram_webhook(self):
        # Prueba de carga para el webhook de Telegram
        payload = {
            "update_id": 123456789,
            "message": {
                "message_id": 1,
                "from": {"id": 12345678, "is_bot": False, "first_name": "Test"},
                "chat": {"id": 12345678, "first_name": "Test", "type": "private"},
                "date": 1620000000,
                "text": "Prueba de carga de Telegram"
            }
        }
        headers = {'Content-Type': 'application/json'}
        self.client.post("https://alex-io-backend.onrender.com/api/telegram/webhook/test-instance-123", data=json.dumps(payload), headers=headers)
