import { useApp } from '../../app/context.tsx';

/** Бокова панель сторінок входу й реєстрації: те саме зображення, що й на головній, і назва з конфігурації. */
export function AuthAside() {
  const { brand } = useApp();
  return (
    <aside className="auth__aside">
      <img src="/images/hero-1280.webp" srcSet="/images/hero-640.webp 640w, /images/hero-1280.webp 1280w" sizes="50vw" alt="" width={1280} height={721} />
      <div className="auth__aside-text">
        <p className="auth__aside-title">{brand.name}</p>
        <p>Запис на прийом, медична історія й рекомендації лікаря – в одному особистому кабінеті.</p>
      </div>
    </aside>
  );
}
