import { useTitle } from '../../lib/useTitle.ts';
import { ButtonLink } from '../../components/ui/Button.tsx';

const WIDTHS = [640, 1280, 1670];

export function Home() {
  useTitle();
  return (
    <main id="main">
      <section className="hero" aria-labelledby="hero-title">
        <img
          className="hero__img"
          src="/images/hero-1280.webp"
          srcSet={WIDTHS.map((w) => `/images/hero-${w}.webp ${w}w`).join(', ')}
          sizes="100vw"
          width={1670}
          height={941}
          alt="Кіт, золотистий ретривер, білий кіт і кролик сидять на оглядовому столі поруч зі стетоскопом"
          fetchPriority="high"
          decoding="async"
        />
        <div className="hero__text">
          <h1 id="hero-title">Піклуємось про кожну лапу</h1>
          <p>Запис на прийом, медична історія й рекомендації лікаря – в одному особистому кабінеті.</p>
          <div className="hero__actions">
            <ButtonLink to="/register" variant="light">
              Створити кабінет
            </ButtonLink>
            <ButtonLink to="/login" variant="outline-light">
              Увійти
            </ButtonLink>
          </div>
        </div>
      </section>

      <section className="container section" aria-labelledby="how-title">
        <h2 id="how-title">Як це працює</h2>
        <ol className="steps">
          <li>
            <h3>Створіть кабінет</h3>
            <p>Зареєструйтеся за номером телефону або отримайте запрошення від адміністратора клініки.</p>
          </li>
          <li>
            <h3>Додайте тварину</h3>
            <p>Вкажіть кличку, вид і дані з ветеринарного паспорта – працівник клініки перевірить їх.</p>
          </li>
          <li>
            <h3>Оберіть час</h3>
            <p>Дивіться вільні інтервали ветеринарів і записуйтесь на зручний час за київським часом.</p>
          </li>
        </ol>
      </section>

      <section className="container section" aria-labelledby="roles-title" style={{ paddingBottom: 'var(--s6)' }}>
        <h2 id="roles-title">Що доступно в кабінеті</h2>
        <div className="roles">
          <div>
            <h3>Власникам тварин</h3>
            <ul>
              <li>Запис на прийом і скасування</li>
              <li>Медична історія з результатами обстежень</li>
              <li>Рекомендації та направлення лікаря</li>
            </ul>
          </div>
          <div>
            <h3>Ветеринарам</h3>
            <ul>
              <li>Прийоми на день за київським часом</li>
              <li>Опис огляду, результати аналізів і файли</li>
              <li>Статуси прийомів і позначки стану тварини</li>
            </ul>
          </div>
          <div>
            <h3>Адміністраторам</h3>
            <ul>
              <li>Профілі клієнтів і запрошення</li>
              <li>Облікові записи працівників і розклад</li>
              <li>Запис клієнтів на прийом</li>
            </ul>
          </div>
        </div>
      </section>
    </main>
  );
}
