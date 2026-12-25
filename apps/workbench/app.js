import { mountConsole } from './console-ui.js';

if (!window.__WISHPLAY_BRIDGE__) {
  await import('./bridge-http.js');
}
mountConsole(window.__WISHPLAY_BRIDGE__);
