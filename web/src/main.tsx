import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { installChunkLoadRecovery } from './lib/chunkLoadRecovery';
import './index.css';


// Show the email binding page if an existing browser session becomes restricted.
const originalFetch = window.fetch.bind(window);
window.fetch = async (...args: Parameters<typeof fetch>) => {
  const response = await originalFetch(...args);
  if (response.status === 403) {
    try {
      const input = args[0];
      const url = new URL(input instanceof Request ? input.url : String(input), window.location.origin);
      if (url.origin === window.location.origin && url.pathname.startsWith('/api/')) {
        const data = await response.clone().json();
        if (data?.code === 'EMAIL_BINDING_REQUIRED') {
          window.dispatchEvent(new Event('novel-copilot:email-binding-required'));
        }
      }
    } catch {
      // Leave non-JSON responses unchanged.
    }
  }
  return response;
};

installChunkLoadRecovery();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
