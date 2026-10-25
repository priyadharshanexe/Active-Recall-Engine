const {defineConfig} = require('@playwright/test');
module.exports = defineConfig({
  testDir: './tests/browser', fullyParallel: true, retries: 0,
  use: {baseURL: 'http://127.0.0.1:5057', trace: 'retain-on-failure'},
  projects: [{name: 'desktop', use: {viewport: {width: 1280, height: 800}}}, {name: 'mobile', use: {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true}}],
  webServer: {command: 'node tests/start-server.cjs', url: 'http://127.0.0.1:5057', reuseExistingServer: false, timeout: 30000},
});
