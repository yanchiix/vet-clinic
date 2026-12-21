import { useEffect } from 'react';
import { useApp } from '../app/context.tsx';

/** Заголовок вкладки: «Сторінка — Назва» (назва бренду з конфігурації). */
export function useTitle(page?: string): void {
  const { brand } = useApp();
  useEffect(() => {
    document.title = page ? `${page} — ${brand.name}` : `${brand.name} — ветеринарна клініка`;
  }, [page, brand.name]);
}
