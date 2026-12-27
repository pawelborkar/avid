import 'video.js/dist/video-js.css';
import './styles/tokens.css';
import './styles/global.css';
import './styles/player-hud.css';
import { mount } from 'svelte';
import App from './App.svelte';
import { registerPwaServiceWorker } from './lib/utils/pwa';

const target = document.getElementById('app');
if (!target) {
  throw new Error('Could not find #app root element');
}

const app = mount(App, { target });

void registerPwaServiceWorker();

export default app;
