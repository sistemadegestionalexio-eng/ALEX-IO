const { describe, test, afterEach } = require('node:test');
const assert = require('node:assert/strict');

describe('middleware/dashboardAuth', () => {
    afterEach(() => {
        delete require.cache[require.resolve('../middleware/dashboardAuth')];
        delete process.env.NODE_ENV;
        delete process.env.DASHBOARD_API_KEY;
    });

    test('does not throw when DASHBOARD_API_KEY is missing in non-production', () => {
        process.env.NODE_ENV = 'development';
        delete process.env.DASHBOARD_API_KEY;
        delete require.cache[require.resolve('../middleware/dashboardAuth')];
        const mod = require('../middleware/dashboardAuth');
        assert.equal(typeof mod.authenticateDashboard, 'function');
    });

    test('throws on require when NODE_ENV=production and DASHBOARD_API_KEY missing', () => {
        process.env.NODE_ENV = 'production';
        delete process.env.DASHBOARD_API_KEY;
        delete require.cache[require.resolve('../middleware/dashboardAuth')];
        assert.throws(() => {
            require('../middleware/dashboardAuth');
        }, /DASHBOARD_API_KEY is required/i);
    });
});
