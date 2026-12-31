import { createRoot } from 'react-dom/client';
import '@/styles.css';
import { App } from './App';
import { Storefront } from '@/pages/web/Storefront';
import { FeedbackProvider } from '@/ui/components/ui';
import { STORE_URL } from '@/config';

const hashStoreMatch = window.location.hash.match(/^#\/c\/([^/?#]+)/i);

if (hashStoreMatch) {
  const slug = decodeURIComponent(hashStoreMatch[1]);
  if (STORE_URL) {
    window.location.replace(`${STORE_URL}/c/${encodeURIComponent(slug)}`);
  } else {
    createRoot(document.getElementById('root')!).render(
      <Storefront slug={slug} />,
    );
  }
} else {
  createRoot(document.getElementById('root')!).render(
    <FeedbackProvider>
      <App />
    </FeedbackProvider>,
  );
}
