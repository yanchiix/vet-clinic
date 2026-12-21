import { Temporal } from '@js-temporal/polyfill';
import { sql } from 'kysely';
import { afterAll, describe, expect, it } from 'vitest';
import { CLINIC_TIME_ZONE } from '../../src/shared/clock.ts';
import { ManualClock } from '../support/clock.ts';
import { closeTestDb, resetDatabase, testDb } from '../support/db.ts';
import { FakeSmsGateway } from '../support/fakes.ts';

const kyiv = (fields: Partial<Temporal.PlainDateTimeLike>) =>
  Temporal.ZonedDateTime.from({ year: 2026, month: 1, day: 1, ...fields, timeZone: CLINIC_TIME_ZONE }, { disambiguation: 'reject' });

// TEST-INFRA: самоперевірка тестового середовища.
describe('TEST-INFRA тестове середовище', () => {
  afterAll(closeTestDb);

  it('керований годинник не залежить від реального часу', () => {
    const clock = new ManualClock('2026-12-21T08:00:00Z');
    clock.advance({ minutes: 5, seconds: 1 });
    expect(clock.now().toString()).toBe('2026-12-21T08:05:01Z');
  });

  it('tzdata Europe/Kyiv: неіснуючий і неоднозначний місцевий час відхиляються', () => {
    expect(() => kyiv({ month: 3, day: 29, hour: 3, minute: 30 })).toThrow(RangeError);
    expect(() => kyiv({ month: 10, day: 25, hour: 3, minute: 30 })).toThrow(RangeError);
    expect(kyiv({ month: 12, day: 21, hour: 10 }).toInstant().toString()).toBe('2026-12-21T08:00:00Z');
  });

  it('міграції застосовано до тестової БД', async () => {
    const { rows } = await sql<{ extname: string }>`SELECT extname FROM pg_extension WHERE extname = 'btree_gist'`.execute(testDb());
    expect(rows).toHaveLength(1);
  });

  it('resetDatabase очищає дані між тестами', async () => {
    const db = testDb();
    await sql`CREATE TABLE harness_probe (id int)`.execute(db);
    try {
      await sql`INSERT INTO harness_probe VALUES (1), (2)`.execute(db);
      await resetDatabase(db);
      const { rows } = await sql<{ n: string }>`SELECT count(*) AS n FROM harness_probe`.execute(db);
      expect(rows[0]?.n).toBe('0');
    } finally {
      await sql`DROP TABLE harness_probe`.execute(db);
    }
  });

  it('паралельні запити виконуються в окремих з’єднаннях одночасно', async () => {
    const db = testDb();
    const started = performance.now();
    const pids = await Promise.all(
      [1, 2].map(() =>
        db.transaction().execute(async (trx) => {
          await sql`SELECT pg_sleep(0.3)`.execute(trx);
          const { rows } = await sql<{ pid: number }>`SELECT pg_backend_pid() AS pid`.execute(trx);
          return rows[0]?.pid;
        }),
      ),
    );
    expect(new Set(pids).size).toBe(2);
    expect(performance.now() - started).toBeLessThan(550);
  });

  it('заглушка SMS фіксує надсилання й імітує відповіді сервісу', async () => {
    const sms = new FakeSmsGateway();
    sms.nextResult = { status: 'timeout' };
    expect(await sms.send('+380671234567', 'код')).toEqual({ status: 'timeout' });
    expect(sms.sent).toHaveLength(1);
  });
});
