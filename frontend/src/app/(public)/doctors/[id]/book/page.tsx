import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PermissionGuardState } from '@/components/ui/UiStates';
import { fetchServerPublicJson, type PublicDoctorDetail } from '@/lib/public-api';
import { fetchServerSessionUser } from '@/lib/server-auth';
import { AppointmentBookingClient } from './AppointmentBookingClient';

export const dynamic = 'force-dynamic';

export default async function AppointmentBookingPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [result, sessionUser] = await Promise.all([
    fetchServerPublicJson<PublicDoctorDetail>(
      `/api/public/doctors/${encodeURIComponent(id)}`,
    ),
    fetchServerSessionUser(),
  ]);
  if (!result.ok) {
    notFound();
  }

  if (sessionUser?.role === 'DOCTOR') {
    return (
      <div className="mx-auto max-w-[720px] px-4 py-12">
        <PermissionGuardState
          title="Unavailable for doctor accounts"
          description="Doctor accounts cannot book clinic appointments with other doctors on the storefront. You can still browse and purchase eligible pharmacy medicines."
          action={
            <Link
              href="/pharmacy"
              className="rounded-pill bg-cf-sky px-5 py-2.5 text-sm font-semibold text-cf-navy no-underline hover:bg-cf-sky-hover"
            >
              Browse Pharmacy
            </Link>
          }
        />
      </div>
    );
  }

  return <AppointmentBookingClient doctor={result.data} />;
}
