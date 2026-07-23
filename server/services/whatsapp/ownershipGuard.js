// Instance-ownership guard, extracted from whatsappSaas.js
// (refactor: task #35, no behavior change — pure cut/paste/rewire).
const { clientConfigs, sessionStatus } = require('./whatsappRuntimeState');

const isOwnerTenant = (req, instanceId) => {
    const tenantId = req.tenant?.id;
    const configTenant = clientConfigs.get(instanceId)?.tenantId;
    const statusTenant = sessionStatus.get(instanceId)?.tenantId;
    const ownerId = configTenant || statusTenant;

    if (!tenantId || !ownerId) return false;
    return ownerId === tenantId;
};

const forbidIfNotOwner = (req, res, instanceId) => {
    if (!isOwnerTenant(req, instanceId)) {
        res.status(403).json({ error: 'Forbidden: instance does not belong to tenant' });
        return true;
    }
    return false;
};

module.exports = { isOwnerTenant, forbidIfNotOwner };
