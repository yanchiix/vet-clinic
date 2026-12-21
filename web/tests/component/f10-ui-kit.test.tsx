import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { describe, expect, it, vi } from 'vitest';
import { Alert } from '../../src/components/ui/Alert.tsx';
import { Button } from '../../src/components/ui/Button.tsx';
import { DataState } from '../../src/components/ui/DataState.tsx';
import { Dialog } from '../../src/components/ui/Dialog.tsx';
import { EmptyState } from '../../src/components/ui/EmptyState.tsx';
import { Field } from '../../src/components/ui/Field.tsx';

// REQ-NF-001: єдина система повторно використовуваних компонентів; доступність.
describe('F10 UI-кіт: Button', () => {
  it('натискання викликає обробник', async () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Зберегти</Button>);
    await userEvent.click(screen.getByRole('button', { name: 'Зберегти' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('у стані завантаження недоступна для повторного натискання й має aria-busy', async () => {
    const onClick = vi.fn();
    render(<Button loading onClick={onClick}>Зберегти</Button>);
    const button = screen.getByRole('button', { name: /Зберегти/ });
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe('F10 UI-кіт: Field', () => {
  it('поєднує підпис і поле; помилка пов’язана через aria-describedby та aria-invalid', () => {
    render(<Field label="Телефон" name="phone" error="Вкажіть номер у форматі +380XXXXXXXXX" />);
    const input = screen.getByLabelText('Телефон');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Вкажіть номер у форматі +380XXXXXXXXX');
  });

  it('без помилки — без aria-invalid; підказка стає описом', () => {
    render(<Field label="Пароль" name="password" type="password" hint="Від 15 до 128 символів" />);
    const input = screen.getByLabelText('Пароль');
    expect(input).not.toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Від 15 до 128 символів');
  });
});

describe('F10 UI-кіт: Dialog', () => {
  function Host({ onClose }: { onClose: () => void }) {
    return (
      <>
        <button>Відкрити</button>
        <Dialog open title="Скасувати запис" onClose={onClose}>
          <button>Підтвердити</button>
        </Dialog>
      </>
    );
  }

  it('має роль dialog, назву, aria-modal і переносить фокус усередину', () => {
    render(<Host onClose={() => {}} />);
    const dialog = screen.getByRole('dialog', { name: 'Скасувати запис' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it('Esc закриває; Tab не виводить фокус за межі діалогу', async () => {
    const onClose = vi.fn();
    render(<Host onClose={onClose} />);
    const user = userEvent.setup();
    await user.tab();
    await user.tab();
    await user.tab();
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('закритий діалог не відображається', () => {
    render(<Dialog open={false} title="Прихований" onClose={() => {}}>x</Dialog>);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('F10 UI-кіт: стани даних', () => {
  it('завантаження: role=status із підписом', () => {
    render(<DataState loading emptyTitle="Порожньо">вміст</DataState>);
    expect(screen.getByRole('status')).toHaveTextContent(/Завантаження/);
    expect(screen.queryByText('вміст')).not.toBeInTheDocument();
  });

  it('помилка: role=alert і кнопка «Повторити» викликає onRetry', async () => {
    const onRetry = vi.fn();
    render(<DataState error="Не вдалося завантажити." onRetry={onRetry} emptyTitle="Порожньо">вміст</DataState>);
    expect(screen.getByRole('alert')).toHaveTextContent('Не вдалося завантажити.');
    await userEvent.click(screen.getByRole('button', { name: 'Повторити' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('порожній список: заголовок і необов’язкова дія', () => {
    render(<DataState empty emptyTitle="Записів немає" emptyAction={<a href="/cabinet">Назад</a>}>вміст</DataState>);
    expect(screen.getByText('Записів немає')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Назад' })).toBeInTheDocument();
    expect(screen.queryByText('вміст')).not.toBeInTheDocument();
  });

  it('готово: показує вміст без службових станів', () => {
    render(<DataState emptyTitle="Порожньо">вміст</DataState>);
    expect(screen.getByText('вміст')).toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('Alert і EmptyState доступні без порушень axe', async () => {
    const { container } = render(
      <main>
        <Alert tone="danger">Помилка</Alert>
        <EmptyState title="Порожньо">Опис</EmptyState>
        <Field label="Ім’я" name="n" />
      </main>,
    );
    expect(await axe(container)).toHaveNoViolations();
  });
});
