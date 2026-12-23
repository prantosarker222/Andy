/// <reference types="vite/client" />

import type { AnddyApi } from '../shared/types';

declare global {
  interface Window {
    anddy: AnddyApi;
  }
  namespace JSX {
    interface IntrinsicElements {
      webview: React.DetailedHTMLProps<
        React.HTMLAttributes<HTMLElement> & {
          src?: string;
          partition?: string;
          allowpopups?: string | boolean;
          useragent?: string;
        },
        HTMLElement
      >;
    }
  }
}
