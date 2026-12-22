import { createRoot } from 'react-dom/client';
import { PWAProvider } from './contexts/PWAContext.tsx';
import App from './App.tsx';
import './index.css';

// Enforce fixed native-like scale by blocking pinch, gesture, ctrl-wheel, and double-tap zoom
if (typeof document !== 'undefined') {
  const preventGesture = (e: Event) => {
    e.preventDefault();
  };
  document.addEventListener('gesturestart', preventGesture, { passive: false });
  document.addEventListener('gesturechange', preventGesture, { passive: false });
  document.addEventListener('gestureend', preventGesture, { passive: false });

  document.addEventListener(
    'touchmove',
    (e: TouchEvent) => {
      if (e.touches.length > 1) {
        e.preventDefault();
      }
    },
    { passive: false },
  );

  let lastTouchEnd = 0;
  document.addEventListener(
    'touchend',
    (e: TouchEvent) => {
      const target = e.target as HTMLElement | null;
      // Do not interfere with rapid taps on interactive controls or text fields
      if (
        target?.closest('button, a, input, textarea, select, [role="button"], [role="switch"]')
      ) {
        return;
      }
      const now = Date.now();
      if (now - lastTouchEnd <= 300) {
        e.preventDefault();
      }
      lastTouchEnd = now;
    },
    { passive: false },
  );

  document.addEventListener(
    'wheel',
    (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
      }
    },
    { passive: false },
  );
}

createRoot(document.getElementById('root')!).render(
  <PWAProvider>
    <App />
  </PWAProvider>,
);
