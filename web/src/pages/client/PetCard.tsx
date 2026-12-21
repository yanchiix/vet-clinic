import { useParams } from 'react-router-dom';
import { PetCardView } from '../../components/shared/PetCardView.tsx';
import { useTitle } from '../../lib/useTitle.ts';

export function ClientPetCard() {
  useTitle('Картка тварини');
  const { petId = '' } = useParams();
  return <PetCardView petId={petId} role="client" />;
}
