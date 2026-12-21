import { APPOINTMENT_STATUS, type Appointment } from '../../api/types.ts';
import { formatKyivDate, formatKyivTime } from '../../lib/time.ts';

export function StatusBadge({ status }: { status: string }) {
  const tone = status === APPOINTMENT_STATUS.done ? 'badge--ok' : status === APPOINTMENT_STATUS.cancelled || status === APPOINTMENT_STATUS.noShow ? 'badge--muted' : '';
  return (
    <span className={`badge ${tone}`} data-status>
      {status}
    </span>
  );
}

export function whenOf(appointment: Appointment): string {
  return `${formatKyivDate(appointment.startsAt)}, ${formatKyivTime(appointment.startsAt)}`;
}
