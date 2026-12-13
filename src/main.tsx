import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

// Register offline-first auto-updating service worker
registerSW({
  immediate: true,
});

// Prevent website-style browser pinch-zoom & gesture-zoom on iOS/Android/trackpads
// while preserving multi-touch inside interactive DSP canvases (.touch-canvas).
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const preventGesture = (e: Event) => {
    e.preventDefault();
  };
  document.addEventListener('gesturestart', preventGesture, {passive: false});
  document.addEventListener('gesturechange', preventGesture, {passive: false});
  document.addEventListener('gestureend', preventGesture, {passive: false});

  document.addEventListener(
    'touchmove',
    (e: TouchEvent) => {
      if (e.touches.length > 1) {
        const target = e.target as HTMLElement | null;
        // Allow modular canvas pinch-zoom to handle its own pointer events without zooming the browser viewport
        if (!target?.closest('.touch-canvas')) {
          e.preventDefault();
        }
      }
    },
    {passive: false},
  );

  // Prevent browser-level Ctrl/Cmd + wheel page zoom (Modular canvas handles its own wheel zoom)
  document.addEventListener(
    'wheel',
    (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
      }
    },
    {passive: false},
  );
}

createRoot(document.getElementById('root')!).render(<App />);
