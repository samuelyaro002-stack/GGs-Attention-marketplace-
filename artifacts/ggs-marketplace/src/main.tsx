import { createRoot } from 'react-dom/client';

import './lib/i18n';
import App from './App';
import { ErrorBoundary } from '@/components/error-boundary';

import './index.css';
import './motion.css';
import './app-uplift.css';

// Remember whether the last input was the keyboard, so focus rings on small controls
// (theme and language) appear for keyboard users and not after a tap.
document.addEventListener('keydown', (event) => { if (event.key === 'Tab') document.documentElement.dataset.input = 'keyboard'; }, true);
document.addEventListener('pointerdown', () => { document.documentElement.dataset.input = 'pointer'; }, true);

createRoot(document.getElementById('root')!, {
  // Keeps caught errors off reportError(), which would raise the dev overlay.
  onCaughtError: (error, errorInfo) => {
    console.error(error, errorInfo.componentStack);
  },
}).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);
