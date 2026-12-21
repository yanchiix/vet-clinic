import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AppRoot } from '../../src/app/AppRoot.tsx';
import type { BrandConfig } from '../../src/config/brand.ts';
import { createFakeApi } from '../support/fake-api.ts';

function renderWith(brand: BrandConfig, path = '/') {
  render(<AppRoot fetchImpl={createFakeApi().fetch} initialEntries={[path]} brand={brand} />);
  return userEvent.setup();
}
const ACME: BrandConfig = { name: 'Клініка «Лапка»', contacts: {} };

describe('F10 конфігурований бренд на сторінках', () => {
  it('назва в шапці, заголовку вкладки та на сторінці входу береться з конфігурації', async () => {
    renderWith(ACME);
    const header = await screen.findByRole('banner');
    expect(within(header).getByRole('link', { name: /Клініка «Лапка»/ })).toHaveAttribute('href', '/');
    expect(document.title).toContain('Клініка «Лапка»');
    expect(document.body.textContent).not.toMatch(/PixieVet/);
  });

  it('вбудований знак доступний без власного логотипа; з логотипом — img із назвою', async () => {
    renderWith({ ...ACME, logo: { src: '/brand/logo.svg' } });
    const header = await screen.findByRole('banner');
    const logo = within(header).getByRole('img', { name: 'Клініка «Лапка»' });
    expect(logo).toHaveAttribute('src', '/brand/logo.svg');
  });

  it('без контактів у конфігурації футер їх не містить; з контактами — працюючі посилання', async () => {
    renderWith(ACME);
    expect(within(await screen.findByRole('contentinfo')).queryByRole('link', { name: /@|\+380/ })).toBeNull();
    expect(document.querySelectorAll('a[href^="tel:"], a[href^="mailto:"]')).toHaveLength(0);
  });

  it('контакти з конфігурації: tel: без пробілів, mailto:, адреса й години текстом', async () => {
    renderWith({ name: 'Лапка', contacts: { phone: '+380 44 123 45 67', email: 'info@example.org', address: 'м. Київ, вул. Прикладна, 1', hours: 'Пн–Пт 09:00–18:00' } });
    const footer = await screen.findByRole('contentinfo');
    expect(within(footer).getByRole('link', { name: '+380 44 123 45 67' })).toHaveAttribute('href', 'tel:+380441234567');
    expect(within(footer).getByRole('link', { name: 'info@example.org' })).toHaveAttribute('href', 'mailto:info@example.org');
    expect(footer).toHaveTextContent('м. Київ, вул. Прикладна, 1');
    expect(footer).toHaveTextContent('Пн–Пт 09:00–18:00');
  });

  it('бренд застосовується й на сторінках входу', async () => {
    renderWith(ACME, '/login');
    expect(await screen.findByRole('link', { name: /Клініка «Лапка»/ })).toBeInTheDocument();
  });
});
