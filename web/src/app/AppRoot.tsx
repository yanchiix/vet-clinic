/**
 * @fileoverview Маршрути інтерфейсу за ролями.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { BrowserRouter, MemoryRouter, Route, Routes } from 'react-router-dom';
import { createApi } from '../api/api.ts';
import { createApiClient } from '../api/client.ts';
import { createSessionStore, type SessionStore } from '../auth/session.ts';
import { CabinetShell } from '../components/layout/CabinetShell.tsx';
import { PublicShell } from '../components/layout/PublicShell.tsx';
import { DEFAULT_BRAND, loadBrand, type BrandConfig } from '../config/brand.ts';
import { AdminAppointmentForm, AdminAppointments } from '../pages/admin/Appointments.tsx';
import { AdminClientForm, AdminHome } from '../pages/admin/Clients.tsx';
import { AdminClientMerge } from '../pages/admin/ClientMerge.tsx';
import { AdminPetCard, AdminPets } from '../pages/admin/Pets.tsx';
import { AdminSchedule } from '../pages/admin/Schedule.tsx';
import { AdminStaff } from '../pages/admin/Staff.tsx';
import { BookAppointment } from '../pages/client/Book.tsx';
import { ClientHome } from '../pages/client/Home.tsx';
import { ClientPetCard } from '../pages/client/PetCard.tsx';
import { PetForm } from '../pages/client/PetForm.tsx';
import { Home } from '../pages/public/Home.tsx';
import { Login } from '../pages/public/Login.tsx';
import { PasswordLink } from '../pages/public/PasswordLink.tsx';
import { ForgotPassword, Register } from '../pages/public/Register.tsx';
import { NotFound } from '../pages/public/Status.tsx';
import { AppointmentRecord } from '../pages/vet/Record.tsx';
import { VetHome } from '../pages/vet/Home.tsx';
import { VetPetCard, VetPetSearch } from '../pages/vet/Pets.tsx';
import { PetResults } from '../pages/vet/Results.tsx';
import { AppContext } from './context.tsx';
import { RequireRole } from './Guards.tsx';

export interface AppRootProps {
  fetchImpl?: typeof fetch;
  /** Для тестів: пам’ятна історія замість адресного рядка браузера. */
  initialEntries?: string[];
  /** Для тестів: сховище сеансу в пам’яті з уже встановленим сеансом. */
  sessionStore?: SessionStore;
  /** Конфігурація бренду; без неї завантажується /brand.json. */
  brand?: BrandConfig;
}

export function AppRoot({ fetchImpl, initialEntries, sessionStore, brand: injectedBrand }: AppRootProps) {
  const [store] = useState(() => sessionStore ?? createSessionStore());
  const [expired, setExpired] = useState(false);
  const [brand, setBrand] = useState<BrandConfig>(injectedBrand ?? DEFAULT_BRAND);
  const fetchRef = useRef(fetchImpl);
  fetchRef.current = fetchImpl;

  const api = useMemo(
    () =>
      createApi(
        createApiClient({
          fetch: (input, init) => (fetchRef.current ?? globalThis.fetch.bind(globalThis))(input, init),
          getToken: () => store.get()?.token,
          onUnauthorized: () => {
            store.clear();
            setExpired(true);
          },
        }),
      ),
    [store],
  );

  useEffect(() => {
    if (injectedBrand) {
      setBrand(injectedBrand);
      return;
    }
    let cancelled = false;
    // Конфігурація бренду — статичний файл, окремо від API.
    void loadBrand(globalThis.fetch.bind(globalThis)).then((loaded) => !cancelled && setBrand(loaded));
    return () => {
      cancelled = true;
    };
  }, [injectedBrand]);

  const value = useMemo(() => ({ api, sessionStore: store, brand, sessionExpired: expired, clearExpired: () => setExpired(false) }), [api, store, brand, expired]);
  const routes = (
    <Routes>
      <Route element={<PublicShell />}>
        <Route index element={<Home />} />
        <Route path="login" element={<Login kind="client" />} />
        <Route path="staff/login" element={<Login kind="staff" />} />
        <Route path="register" element={<Register />} />
        <Route path="forgot-password" element={<ForgotPassword />} />
        <Route path="invitation" element={<PasswordLink kind="client" />} />
        <Route path="staff/password" element={<PasswordLink kind="staff" />} />
        <Route path="*" element={<NotFound />} />
      </Route>

      <Route element={<RequireRole role="client" />}>
        <Route element={<CabinetShell />}>
          <Route path="cabinet" element={<ClientHome />} />
          <Route path="cabinet/pets/new" element={<PetForm />} />
          <Route path="cabinet/pets/:petId" element={<ClientPetCard />} />
          <Route path="cabinet/appointments/new" element={<BookAppointment />} />
        </Route>
      </Route>

      <Route element={<RequireRole role="veterinarian" />}>
        <Route element={<CabinetShell />}>
          <Route path="staff/vet" element={<VetHome />} />
          <Route path="staff/vet/pets" element={<VetPetSearch />} />
          <Route path="staff/vet/pets/:petId" element={<VetPetCard />} />
          <Route path="staff/vet/pets/:petId/results" element={<PetResults />} />
          <Route path="staff/vet/appointments/:appointmentId/record" element={<AppointmentRecord />} />
        </Route>
      </Route>

      <Route element={<RequireRole role="administrator" />}>
        <Route element={<CabinetShell />}>
          <Route path="staff/admin" element={<AdminHome />} />
          <Route path="staff/admin/clients/new" element={<AdminClientForm />} />
          <Route path="staff/admin/clients/merge" element={<AdminClientMerge />} />
          <Route path="staff/admin/pets" element={<AdminPets />} />
          <Route path="staff/admin/pets/:petId" element={<AdminPetCard />} />
          <Route path="staff/admin/appointments" element={<AdminAppointments />} />
          <Route path="staff/admin/appointments/new" element={<AdminAppointmentForm />} />
          <Route path="staff/admin/schedule" element={<AdminSchedule />} />
          <Route path="staff/admin/staff" element={<AdminStaff />} />
        </Route>
      </Route>
    </Routes>
  );
  return <AppContext.Provider value={value}>{initialEntries ? <MemoryRouter initialEntries={initialEntries}>{routes}</MemoryRouter> : <BrowserRouter>{routes}</BrowserRouter>}</AppContext.Provider>;
}
