import { createRoot } from 'react-dom/client';
import '@/styles.css';
import { App } from './App';
import { Storefront } from '@/pages/web/Storefront';
import { FeedbackProvider } from '@/ui/components/ui';

const hashStoreMatch = window.location.hash.match(/^#\/c\/([^/?#]+)/i);

if (hashStoreMatch) {
  createRoot(document.getElementById('root')!).render(
    <Storefront slug={decodeURIComponent(hashStoreMatch[1])} />,
  );
} else {
  createRoot(document.getElementById('root')!).render(
    <FeedbackProvider>
      <App />
    </FeedbackProvider>,
  );
}
