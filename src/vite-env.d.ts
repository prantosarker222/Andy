/// <reference types="vite/client" />

import type { AnddyApi } from '../shared/types';

declare global {
  interface Window {
    anddy: AnddyApi;
  }
}
