import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeApi, ids, sessionRoutes } from '../support/fake-api.ts';
import { renderAs } from '../support/render.tsx';

/** За контрактом `getStaffScheduleForDate` повертає 404, коли розклад на дату не задано. */
const api = (schedule: { status: number; code: string }) =>
  createFakeApi({
    ...sessionRoutes('administrator'),
    'GET /staff-accounts': { body: { items: [{ id: ids.vet, login: 'vet.demo', role: 'veterinarian', blocked: false }] } },
    'GET /staff-schedules/:id/:date': { status: schedule.status, body: { code: schedule.code, message: 'Помилка.' } },
    'PUT /staff-schedules/:id/:date': (call) => ({ body: call.body }),
  });

async function choose(fake: ReturnType<typeof api>) {
  const view = renderAs('administrator', fake, '/staff/admin/schedule');
  await view.user.selectOptions(await screen.findByLabelText('Ветеринар'), ids.vet);
  await view.user.type(screen.getByLabelText('Дата'), '2027-06-01');
  return view;
}

describe('F10 REQ-F-036 AC-F-036: розклад на дату, для якої його ще не задано', () => {
  it('REQ-F-036 AC-F-036: після 404 адміністратор додає інтервал і зберігає розклад', async () => {
    const fake = api({ status: 404, code: 'not_found' });
    const { user } = await choose(fake);
    await user.click(await screen.findByRole('button', { name: 'Додати інтервал' }));
    await user.type(screen.getByLabelText('Початок 1'), '09:00');
    await user.type(screen.getByLabelText('Кінець 1'), '13:00');
    await user.click(screen.getByRole('button', { name: 'Зберегти розклад' }));
    await waitFor(() => expect(fake.callsTo('PUT', `/staff-schedules/${ids.vet}/2027-06-01`)).toHaveLength(1));
    expect(fake.callsTo('PUT', /staff-schedules/)[0]?.body).toEqual({ intervals: [{ start: '09:00', end: '13:00' }] });
  });

  it('REQ-F-036: інша помилка читання не відкриває форму, а пропонує повторити', async () => {
    await choose(api({ status: 500, code: 'internal_error' }));
    expect(await screen.findByRole('button', { name: 'Повторити' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Зберегти розклад' })).not.toBeInTheDocument();
  });
});
