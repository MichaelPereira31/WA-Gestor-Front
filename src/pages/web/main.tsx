import { createRoot } from 'react-dom/client';
import '@/styles.css';
import { initWebRuntime } from '@/web/waapi-router';
import { App } from '@/pages/dashboard/App';
import { Storefront } from '@/pages/web/Storefront';
import { BookingPage } from '@/pages/web/BookingPage';
import { FeedbackProvider } from '@/ui/components/ui';

const storeMatch =
  window.location.pathname.match(/^\/c\/([^/]+)\/?$/i) ??
  window.location.hash.match(/^#\/c\/([^/?#]+)/i);

const bookingMatch =
  window.location.pathname.match(/^\/agendar\/([^/]+)\/?$/i) ??
  window.location.hash.match(/^#\/agendar\/([^/?#]+)/i);

if (storeMatch) {
  createRoot(document.getElementById('root')!).render(
    <Storefront slug={decodeURIComponent(storeMatch[1])} />,
  );
} else if (bookingMatch) {
  createRoot(document.getElementById('root')!).render(
    <BookingPage slug={decodeURIComponent(bookingMatch[1])} />,
  );
} else {
  initWebRuntime();
  createRoot(document.getElementById('root')!).render(
    <FeedbackProvider>
      <App />
    </FeedbackProvider>,
  );
}
