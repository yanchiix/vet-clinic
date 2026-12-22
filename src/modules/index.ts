/**
 * @fileoverview Складання обробників операцій контракту та схем безпеки з усіх предметних модулів.
 */

import type { FastifyRequest } from 'fastify';
import type { Handlers } from '../app.ts';
import { createClientSessionHandlers } from './access/client-sessions.ts';
import { createAuthHandlers, createSessionHandlers } from './access/sessions.ts';
import { createClientCredentialHandlers } from './clients/credentials.ts';
import { createClientInvitationHandlers } from './clients/invitations.ts';
import { createClientMergeHandlers } from './clients/merge.ts';
import { createClientProfileHandlers } from './clients/profiles.ts';
import { createRecoveryHandlers } from './clients/recovery.ts';
import { createRegistrationHandlers } from './clients/registration.ts';
import { createAppointmentHandlers } from './appointments/appointments.ts';
import { createRecommendationHandlers } from './care/recommendations.ts';
import { createReferralHandlers } from './care/referrals.ts';
import { createScheduleHandlers } from './appointments/schedules.ts';
import { createStatusHandlers } from './appointments/status.ts';
import type { ModuleDeps } from './deps.ts';
import { createMedicalRecordHandlers } from './medical/records.ts';
import { createPetCardHandlers } from './pets/cards.ts';
import { createPetEventHandlers } from './pets/events.ts';
import { createProposalHandlers } from './pets/proposals.ts';
import { createPetSearchHandlers } from './pets/search.ts';
import { createAccountHandlers } from './staff/accounts.ts';
import { createPasswordLinkHandlers } from './staff/password-links.ts';

type SecurityHandler = (request: FastifyRequest) => Promise<void>;

export interface Modules {
  handlers: Handlers;
  /** Перевірка схем безпеки контракту; відсутня схема лишається закритою (fail closed). */
  securityHandlers: { StaffAuth?: SecurityHandler; ClientAuth?: SecurityHandler };
}

/** Обробники операцій контракту з усіх модулів (додаються функціональними пакетами). */
export function createModules(deps: ModuleDeps): Modules {
  return {
    handlers: {
      ...createSessionHandlers(deps),
      ...createPasswordLinkHandlers(deps),
      ...createAccountHandlers(deps),
      ...createClientSessionHandlers(deps),
      ...createClientProfileHandlers(deps),
      ...createClientInvitationHandlers(deps),
      ...createClientMergeHandlers(deps),
      ...createRegistrationHandlers(deps),
      ...createClientCredentialHandlers(deps),
      ...createRecoveryHandlers(deps),
      ...createPetCardHandlers(deps),
      ...createProposalHandlers(deps),
      ...createPetEventHandlers(deps),
      ...createPetSearchHandlers(deps),
      ...createScheduleHandlers(deps),
      ...createAppointmentHandlers(deps),
      ...createStatusHandlers(deps),
      ...createMedicalRecordHandlers(deps),
      ...createRecommendationHandlers(deps),
      ...createReferralHandlers(deps),
    },
    securityHandlers: createAuthHandlers(deps),
  };
}
