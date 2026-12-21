'use strict';

// Web and AirConsole read the manifest. The TV workflows use the tag.
const version = require('../package.json').version;
const lock = require('../package-lock.json');
const tag = process.argv[2];
if (!tag || [version, lock.version, lock.packages[''].version].some(v => v !== tag)) {
  throw new Error('Release tag ' + tag + ' must match package.json and both root versions in package-lock.json');
}
