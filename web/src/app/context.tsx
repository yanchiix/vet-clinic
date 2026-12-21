import { createContext, useContext, useSyncExternalStore } from 'react';
import type { Api } from '../api/api.ts';
import type { Session, SessionStore } from '../auth/session.ts';
import type { BrandConfig } from '../config/brand.ts';

export interface AppContextValue {
  api: Api;
  sessionStore: SessionStore;
  brand: BrandConfig;
  /** Сеанс завершено сервером (401) і користувач ще не увійшов знову. */
  sessionExpired: boolean;
  clearExpired: () => void;
}
export const AppContext = createContext<AppContextValue | undefined>(undefined);

export function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (!value) throw new Error('AppContext відсутній');
  return value;
}
export function useSession(): Session | undefined {
  const { sessionStore } = useApp();
  return useSyncExternalStore(sessionStore.subscribe, sessionStore.get, sessionStore.get);
}
