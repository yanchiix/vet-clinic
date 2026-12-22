import type { components } from './schema.d.ts';

type S = components['schemas'];
export type Appointment = S['Appointment'];
export type MedicalRecord = S['MedicalRecord'];
export type StaffAccount = S['StaffAccount'];
export type ClientProfile = S['ClientProfile'];
export type PetSummary = S['PetSummary'];
export type Pet = S['Pet'];
export type PasswordLink = S['PasswordLink'];
export type Recommendation = S['Recommendation'];
export type Referral = S['Referral'];
export type Slot = S['AppointmentSlotList']['items'][number];
export interface Items<T> {
  items: T[];
}
export const APPOINTMENT_STATUS = { confirmed: 'Підтверджено', done: 'Проведений', cancelled: 'Скасований', noShow: 'Неявка' } as const;
