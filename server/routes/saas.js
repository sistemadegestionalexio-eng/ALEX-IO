/**
 * server/routes/saas.js
 *
 * Thin composing router. This file used to contain ~1444 lines of route
 * handlers directly; they've been extracted into cohesive sub-router
 * files under routes/saas/ (same pattern already used by this project
 * for routes/saas/dialerRoutes.js, voiceAgentRoutes.js, etc.). This is a
 * PURE structural refactor — same mount point in index.js
 * (app.use('/api/saas', authenticateTenant, tenantLimiter, saasRouter)),
 * same effective paths/methods/response shapes/status codes as before.
 *
 * NOTE: saas.js itself has NO internal auth guard — it relies entirely on
 * how it's mounted in index.js. Do not add one here without checking that
 * mount.
 *
 * NOTE: routes/saas/knowledgeBaseLegacyRoutes.js (/knowledge/*) was dead/
 * unreachable code — shadowed by routes/saas/knowledgeRoutes.js, mounted
 * earlier in index.js via whatsappRouter. Confirmed unreachable (no test
 * depended on it) and removed on 22 Oct 2026.
 */
const express = require('express');
const router = express.Router();

router.use(require('./saas/conversationsMemoriesRoutes'));
router.use(require('./saas/channelCredentialsRoutes'));
router.use(require('./saas/catalogKeyRoutes'));
router.use(require('./saas/learningNotificationsRoutes'));
router.use(require('./saas/predictiveAnalyticsRoutes'));
router.use(require('./saas/channelOverviewRoutes'));
router.use(require('./saas/supportAskRoutes'));
router.use(require('./saas/partnerAiCostsRoutes'));
router.use(require('./saas/apiKeysRoutes'));
router.use(require('./saas/callCenterRoutes'));
router.use(require('./saas/agentActionsRoutes'));

module.exports = router;
