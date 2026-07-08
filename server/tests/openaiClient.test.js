const { describe, test, afterEach } = require('node:test');
const assert = require('node:assert/strict');

describe('services/openaiClient', () => {
    afterEach(() => {
        delete require.cache[require.resolve('../services/openaiClient')];
        delete process.env.OPENAI_API_KEY;
    });

    test('returns a stub client when OPENAI_API_KEY is missing and the stub throws a clear error', async () => {
        delete process.env.OPENAI_API_KEY;
        delete require.cache[require.resolve('../services/openaiClient')];
        const { getOpenAI } = require('../services/openaiClient');

        const client = getOpenAI();
        await assert.rejects(
            () => client.chat.completions.create(),
            /OpenAI API key not configured/
        );
    });
});
