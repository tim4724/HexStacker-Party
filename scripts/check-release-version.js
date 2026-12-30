'use strict';

// Web and AirConsole read the manifest. The TV workflows use the tag.
const version = require('../package.json').version;
const lock = require('../package-lock.json');
const tag = process.argv[2];
// X.Y.Z-web releases version X.Y.Z without the TV apps.
const released = tag?.replace(/-web$/, '');
if (!released || [version, lock.version, lock.packages[''].version].some(v => v !== released)) {
  throw new Error('Release tag ' + tag + ' must match package.json and both root versions in package-lock.json');
}
