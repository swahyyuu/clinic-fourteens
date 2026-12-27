import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { fetchServerPublicJson, type PublicDoctorDetail } from '@/lib/public-api';
import { CredentialCanvasViewer } from './CredentialCanvasViewer';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Credential Verification Preview — Clinic Fourteens',
  robots: { index: false, follow: false },
};

interface CredentialPageProps {
  params: Promise<{ id: string; type: string }>;
}

export default async function CredentialPreviewPage({ params }: CredentialPageProps) {
  const { id, type } = await params;
  if (type !== 'str' && type !== 'sip') {
    notFound();
  }

  const result = await fetchServerPublicJson<PublicDoctorDetail>(
    `/api/public/doctors/${encodeURIComponent(id)}`,
  );
  if (!result.ok) {
    notFound();
  }

  const doctor = result.data;
  const label =
    type === 'str' ? `STR ${doctor.strNumber} (Valid Seumur Hidup)` : `SIP ${doctor.sipNumber}`;

  return (
    <CredentialCanvasViewer
      doctorId={doctor.id}
      type={type}
      initialDoctorName={doctor.fullName}
      initialCredentialLabel={label}
    />
  );
}
