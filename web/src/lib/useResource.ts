import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../api/errors.ts';
import { messageFor } from '../api/messages.ts';

export interface Resource<T> {
  data: T | undefined;
  loading: boolean;
  error: string | undefined;
  reload: () => void;
}

/** Завантаження даних із станами: завантаження, помилка, готово. Без таймерів і опитування. */
export function useResource<T>(load: () => Promise<T>, deps: unknown[], enabled = true): Resource<T> {
  const [state, setState] = useState<{ data: T | undefined; loading: boolean; error: string | undefined }>({ data: undefined, loading: enabled, error: undefined });
  const [nonce, setNonce] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    if (!enabled) {
      setState({ data: undefined, loading: false, error: undefined });
      return;
    }
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: undefined }));
    loadRef.current().then(
      (data) => !cancelled && setState({ data, loading: false, error: undefined }),
      (error: unknown) => {
        if (cancelled) return;
        const text = error instanceof ApiError ? messageFor(error) : messageFor({ status: 0, code: 'unexpected_error' });
        setState({ data: undefined, loading: false, error: text });
      },
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, enabled, nonce]);
  const reload = useCallback(() => setNonce((n) => n + 1), []);
  return { ...state, reload };
}

export function errorText(error: unknown): string {
  return error instanceof ApiError ? messageFor(error) : messageFor({ status: 0, code: 'unexpected_error' });
}
