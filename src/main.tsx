import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { initUiTextScale } from './lib/textScale';
import './index.css';

initUiTextScale();

try {
  registerSW({
    immediate: true,
    onRegisterError() {
      // Non-fatal in restricted WebViews or private contexts
    },
  });
} catch {
  // Ignore SW registration errors so the app always boots
}

createRoot(document.getElementById('root')!).render(<App />);
