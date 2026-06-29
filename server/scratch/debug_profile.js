const inclusiveService = require('../services/inclusiveProfileService');

async function debug() {
    const userIdentifier = 'test_senior_user_debug';
    const tenantId = 'demo-testing';

    const messages = [
        { msg: 'si', delay: 50 },
        { msg: 'no', delay: 55 },
        { msg: 'ok', delay: 60 }
    ];

    let profile = null;
    const history = [];

    for (let i = 0; i < messages.length; i++) {
        const item = messages[i];
        profile = await inclusiveService.analyzeAndUpdateProfile({
            userIdentifier,
            tenantId,
            message: item.msg,
            responseTimeSec: item.delay,
            previousMessages: [...history]
        });
        console.log(`Step ${i + 1} Profile:`, JSON.stringify(profile, null, 2));
        history.push(item.msg);
    }
}

debug();
