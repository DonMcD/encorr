import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { ApiError } from './api.ts';
import { App } from './App.tsx';
import './index.css';

const client: QueryClient = new QueryClient({
  queryCache: new QueryCache({
    // The session ended elsewhere: ask again who is signed in, which brings up the sign-in page.
    onError: (e) => { if (e instanceof ApiError && e.status === 401) void client.invalidateQueries({ queryKey: ['status'] }); },
  }),
  defaultOptions: { queries: { refetchOnWindowFocus: false, retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 429) } },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <BrowserRouter><App /></BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
