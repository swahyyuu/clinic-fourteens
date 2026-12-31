import { isSafeRelativeRedirect } from '@clinic-fourteens/shared';
import { redirect } from 'next/navigation';
import { StorefrontShell } from '@/components/layout/StorefrontShell';
import type { PharmacyProductDetail } from '@/lib/pharmacy-api';
import { fetchServerPublicJson, type PublicDoctorDetail } from '@/lib/public-api';
import { fetchServerSessionUser, getServerCookieHeader } from '@/lib/server-auth';
import { LiveChatCheckoutClient } from './LiveChatCheckoutClient';

export const dynamic = 'force-dynamic';

interface NewConsultationPageProps {
  searchParams: Promise<{
    doctorId?: string;
    type?: string;
    productId?: string;
    productSlug?: string;
    lockedSpecialist?: string;
    returnTo?: string;
  }>;
}

export default async function NewConsultationPage({ searchParams }: NewConsultationPageProps) {
  const params = await searchParams;
  const user = await fetchServerSessionUser();
  const nextQuery = new URLSearchParams();
  if (params.doctorId) nextQuery.set('doctorId', params.doctorId);
  if (params.type) nextQuery.set('type', params.type);
  if (params.productId) nextQuery.set('productId', params.productId);
  if (params.lockedSpecialist === 'true') nextQuery.set('lockedSpecialist', 'true');
  if (params.returnTo && isSafeRelativeRedirect(params.returnTo)) {
    nextQuery.set('returnTo', params.returnTo);
  }
  const nextPath = nextQuery.toString()
    ? `/consultations/new?${nextQuery.toString()}`
    : '/consultations/new';

  if (!user) {
    redirect(`/login?next=${encodeURIComponent(nextPath)}`);
  }

  const cookieHeader = await getServerCookieHeader();
  let initialDoctor: PublicDoctorDetail | null = null;
  if (params.doctorId) {
    const docRes = await fetchServerPublicJson<PublicDoctorDetail>(
      `/api/public/doctors/${encodeURIComponent(params.doctorId)}`,
      { cookieHeader: cookieHeader || undefined },
    );
    if (docRes.ok) initialDoctor = docRes.data;
  }

  // Fallback: fetch list so user can select or inspect an Obat Keras trigger product cleanly
  const doctorsRes = await fetchServerPublicJson<{ items: PublicDoctorDetail[] }>(
    '/api/public/doctors',
    { cookieHeader: cookieHeader || undefined },
  );
  const allDoctors = doctorsRes.ok ? doctorsRes.data.items : [];

  const pharmacyRes = await fetchServerPublicJson<{
    items: Array<{
      id: string;
      slug: string;
      name: string;
      isObatKeras: boolean;
    }>;
  }>('/api/public/pharmacy?classification=OBAT_KERAS&pageSize=24');
  const obatKerasProducts = pharmacyRes.ok
    ? pharmacyRes.data.items.filter((p) => p.isObatKeras)
    : [];

  let initialProduct: { id: string; slug: string; name: string } | null = null;
  if (params.productId) {
    const match = obatKerasProducts.find((p) => p.id === params.productId);
    if (match) {
      initialProduct = { id: match.id, slug: match.slug, name: match.name };
    } else if (params.productSlug) {
      const prodRes = await fetchServerPublicJson<PharmacyProductDetail>(
        `/api/public/pharmacy/${encodeURIComponent(params.productSlug)}`,
      );
      if (prodRes.ok && prodRes.data.isObatKeras) {
        initialProduct = {
          id: prodRes.data.id,
          slug: prodRes.data.slug,
          name: prodRes.data.name,
        };
      }
    }
  }

  const initialType =
    params.type === 'OBAT_KERAS_PRODUCT' && initialProduct
      ? 'OBAT_KERAS_PRODUCT'
      : params.type === 'OBAT_KERAS_PRODUCT'
        ? 'OBAT_KERAS_PRODUCT'
        : 'GENERAL_SPECIALIST';

  const lockedSpecialist = params.lockedSpecialist === 'true' && Boolean(initialDoctor);
  const backHref =
    params.returnTo && isSafeRelativeRedirect(params.returnTo)
      ? params.returnTo
      : '/doctors';

  return (
    <StorefrontShell>
      <LiveChatCheckoutClient
        currentUserId={user.id}
        initialDoctor={initialDoctor}
        doctors={allDoctors}
        obatKerasProducts={obatKerasProducts}
        initialType={initialType}
        initialProductId={initialProduct?.id ?? ''}
        lockedSpecialist={lockedSpecialist}
        backHref={backHref}
      />
    </StorefrontShell>
  );
}
