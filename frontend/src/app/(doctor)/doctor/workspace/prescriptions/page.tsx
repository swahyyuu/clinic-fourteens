import { DoctorRxIssuanceClient } from './DoctorRxIssuanceClient';

export const dynamic = 'force-dynamic';

export default async function DoctorPrescriptionsPage({
  searchParams,
}: {
  searchParams: Promise<{ consultationId?: string }>;
}) {
  const params = await searchParams;
  return <DoctorRxIssuanceClient initialConsultationId={params.consultationId ?? ''} />;
}
