import { notFound } from 'next/navigation';
import { fetchServerPublicJson, type PublicDoctorDetail } from '@/lib/public-api';
import { AppointmentBookingClient } from './AppointmentBookingClient';

export const dynamic = 'force-dynamic';

export default async function AppointmentBookingPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const result = await fetchServerPublicJson<PublicDoctorDetail>(
    `/api/public/doctors/${encodeURIComponent(id)}`,
  );
  if (!result.ok) {
    notFound();
  }

  return <AppointmentBookingClient doctor={result.data} />;
}
