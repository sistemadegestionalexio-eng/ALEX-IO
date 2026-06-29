require('dotenv').config();
const axios = require('axios');

async function testOpenAI() {
    const key = process.env.OPENAI_API_KEY;
    console.log('OpenAI Key:', key ? 'Present' : 'Missing');
    try {
        const response = await axios.post(
            'https://api.openai.com/v1/chat/completions',
            {
                model: 'gpt-4o-mini',
                messages: [{ role: 'user', content: 'Hello, tell me a 1-word greeting.' }]
            },
            {
                headers: { Authorization: `Bearer ${key}` },
                timeout: 15000
            }
        );
        console.log('Success:', response.data.choices[0].message.content);
    } catch (e) {
        console.error('Error Status:', e.response?.status);
        console.error('Error Data:', JSON.stringify(e.response?.data, null, 2));
    }
}

testOpenAI();
