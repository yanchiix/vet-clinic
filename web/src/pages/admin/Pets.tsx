import { useParams } from 'react-router-dom';
import { PetCardView } from '../../components/shared/PetCardView.tsx';
import { PetSearchView } from '../../components/shared/PetSearchView.tsx';
import { useTitle } from '../../lib/useTitle.ts';

export function AdminPets() {
  useTitle('Тварини');
  return <PetSearchView basePath="/staff/admin/pets" />;
}
export function AdminPetCard() {
  useTitle('Картка тварини');
  const { petId = '' } = useParams();
  return <PetCardView petId={petId} role="administrator" />;
}
