/**
 * discordAPI.js — DEPRECATED
 *
 * This file is a legacy duplicate of discordAdapter.js and is NOT used
 * by the AdapterFactory or any active route.
 *
 * DO NOT import this file. Use discordAdapter.js instead via AdapterFactory:
 *   const { getAdapter } = require('./adapterFactory');
 *
 * This file is kept temporarily to avoid breaking any direct imports
 * that may exist in older branches, but will be removed in a future cleanup.
 */

const DiscordAdapter = require('./discordAdapter');

// Re-export the real adapter to prevent breakage if anyone imports this by mistake
module.exports = DiscordAdapter;
