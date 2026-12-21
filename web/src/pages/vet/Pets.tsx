
import { useParams } from 'react-router-dom';
import { PetCardView } from '../../components/shared/PetCardView.tsx';
import { PetSearchView } from '../../components/shared/PetSearchView.tsx';
import { useTitle } from '../../lib/useTitle.ts';

export function VetPetSearch() {
  useTitle('Пошук тварин');
  return <PetSearchView basePath="/staff/vet/pets" />;
}
export function VetPetCard() {
  useTitle('Картка тварини');
  const { petId = '' } = useParams();
  return <PetCardView petId={petId} role="veterinarian" />;
}
