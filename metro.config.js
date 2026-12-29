const os = require('os');
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');
const { FileStore } = require('metro-cache');

const config = getDefaultConfig(__dirname);

if (!config.resolver.sourceExts.includes('mjs')) {
  config.resolver.sourceExts.push('mjs');
}

// Isolate Metro cache from other local apps (e.g. rivorider) to prevent
// cross-project cache collisions and BinaryFileStore deserialization errors.
config.cacheStores = [
  new FileStore({
    root: path.join(os.tmpdir(), 'metro-cache-rivocustomer'),
  }),
];

module.exports = config;
