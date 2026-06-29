require('dotenv').config();
const axios = require('axios');

async function testGemini() {
    const geminiKey = (process.env.GEMINI_API_KEY || '').replace(/['"]/g, '').trim();
    console.log('Gemini Key:', geminiKey ? 'Present' : 'Missing');
    try {
        const response = await axios.post(
            `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${geminiKey}`,
            { contents: [{ parts: [{ text: "Hello, tell me a 1-word greeting." }] }] },
            { timeout: 15000 }
        );
        console.log('Success:', response.data.candidates?.[0]?.content?.parts?.[0]?.text);
    } catch (e) {
        console.error('Error Status:', e.response?.status);
        console.error('Error Data:', JSON.stringify(e.response?.data, null, 2));
    }
}

testGemini();
