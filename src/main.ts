import { createApp } from 'vue';
import App from './App.vue';
import { initToolRouter } from './core/router';
import './styles/theme.css';
import './styles/base.css';

initToolRouter();

createApp(App).mount('#app');
