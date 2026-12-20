// @ts-check
const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  fullyParallel: true,
  // One retry on CI only: the first test on each worker can time out while the
  // shared webServer is still bundling. Local runs stay strict at 0.
  retries: process.env.CI ? 1 : 0,
  // The runner has no GPU, so every page that shows boards draws them on its four
  // cores. With four such pages at once, tests ran into their time limits.
  workers: process.env.CI ? 2 : undefined,
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${process.env.PW_PORT || '4100'}`,
    actionTimeout: 5000,
    // test.yml keeps them with the run: a failure there often has no twin here.
    trace: process.env.CI ? 'retain-on-failure' : 'off',
  },
  webServer: {
    // Build first and force bundle serving (SERVE_BUNDLES=1) so both projects
    // run against the real content-hashed bundles, exercising the concatenation
    // (strict-mode flattening, cross-file hoisting) that ships to users — the
    // e2e project gets the web bundles, e2e-airconsole the AC variants that go
    // into the AirConsole ZIP.
    command: 'npm run build && node server/index.js',
    env: {
      ...process.env,
      PORT: process.env.PW_PORT || '4100',
      SERVE_BUNDLES: '1',
    },
    port: Number(process.env.PW_PORT || 4100),
    reuseExistingServer: false,
  },
  projects: [
    {
      name: 'e2e',
      testDir: './tests/e2e',
      testIgnore: /airconsole[^/]*\.spec\.js$/,
      use: { viewport: { width: 1280, height: 720 } },
    },
    {
      name: 'e2e-airconsole',
      testDir: './tests/e2e',
      testMatch: /airconsole[^/]*\.spec\.js$/,
      use: { viewport: { width: 1280, height: 720 } },
    },
  ],
});
