import { useCallback, useRef, useState } from 'react';

/**
 * Захист від подвійного надсилання: прапорець у `ref` змінюється синхронно, тому другий клік чи Enter
 * у тому ж такті не проходить, навіть якщо React ще не перемалював кнопку; `busy` — лише для показу стану.
 */
export function useSubmitGuard() {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const isRunning = useCallback(() => running.current, []);
  const begin = useCallback(() => {
    running.current = true;
    setBusy(true);
  }, []);
  const end = useCallback(() => {
    running.current = false;
    setBusy(false);
  }, []);
  return { busy, isRunning, begin, end };
}
