import { KycVerificationClient } from './KycVerificationClient';

export const dynamic = 'force-dynamic';

export default async function PrescriptionKycPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ next?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const nextPath = sp.next === 'pickup' ? 'pickup' : 'online';
  return <KycVerificationClient prescriptionId={id} nextAction={nextPath} />;
}
