'use client';

import { ChevronLeft, ChevronRight, MessageSquare } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { DoctorStatusBadge } from '@/components/ui/DoctorStatusBadge';
import { FeeDiscountDisplay } from '@/components/ui/FeeDiscountDisplay';
import { LazySection } from '@/components/ui/LazySection';
import { ScrollReveal3D } from '@/components/ui/ScrollReveal3D';
import { ApiErrorBanner, SkeletonCardGrid } from '@/components/ui/UiStates';
import { apiRequest } from '@/lib/auth-api';
import type {
  RecommendedSpecialist,
  RecommendedSpecialistPagination,
} from '@/lib/pharmacy-api';

interface ConsultSpecialistSectionProps {
  productId: string;
  productSlug: string;
  productName: string;
  isObatKeras: boolean;
  initialDoctors: RecommendedSpecialist[];
  initialPagination: RecommendedSpecialistPagination;
  viewerIsDoctor?: boolean;
}

export function ConsultSpecialistSection({
  productId,
  productSlug,
  productName,
  isObatKeras,
  initialDoctors,
  initialPagination,
  viewerIsDoctor = false,
}: ConsultSpecialistSectionProps) {
  const [doctors, setDoctors] = useState<RecommendedSpecialist[]>(initialDoctors);
  const [pagination, setPagination] = useState<RecommendedSpecialistPagination>(initialPagination);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (initialPagination.totalItems === 0 && doctors.length === 0) {
    return null;
  }

  const loadPage = async (nextPage: number) => {
    setLoading(true);
    setError(null);
    const res = await apiRequest<{
      items: RecommendedSpecialist[];
      pagination: RecommendedSpecialistPagination;
    }>(
      `/api/public/pharmacy/${encodeURIComponent(productSlug)}/doctors?page=${nextPage}&pageSize=${pagination.pageSize}`,
    );
    setLoading(false);
    if (!res.ok || !res.data) {
      setError(res.message ?? 'Unable to load specialists right now.');
      return;
    }
    setDoctors(res.data.items);
    setPagination(res.data.pagination);
  };

  return (
    <section
      id="consult-specialist"
      aria-labelledby="consult-specialist-heading"
      className="mt-8 rounded-lg border border-cf-border bg-white p-6 shadow-card"
    >
      <div>
        <h2
          id="consult-specialist-heading"
          className="font-display text-lg font-bold text-cf-danger"
        >
          Consult Specialist
        </h2>
        <p className="mt-1 text-xs text-cf-muted">
          Speak with a licensed specialist about {productName}
          {isObatKeras ? ' to receive a doctor-signed E-Prescription if clinically appropriate.' : '.'}
        </p>
      </div>

      {error ? (
        <div className="mt-4">
          <ApiErrorBanner message={error} onRetry={() => void loadPage(pagination.page)} />
        </div>
      ) : loading ? (
        <div className="mt-4">
          <SkeletonCardGrid
            count={2}
            colsClass="grid-cols-1 gap-4 md:grid-cols-2"
            cardHeightClass="h-36"
            label="Loading recommended specialists"
          />
        </div>
      ) : (
        <LazySection
          className="mt-4"
          fallback={
            <SkeletonCardGrid
              count={2}
              colsClass="grid-cols-1 gap-4 md:grid-cols-2"
              cardHeightClass="h-36"
              label="Loading recommended specialists"
            />
          }
        >
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {doctors.map((doc, idx) => {
              const consultType = isObatKeras ? 'OBAT_KERAS_PRODUCT' : 'GENERAL';
              const showOnline = Boolean(doc.onlineBadgeVisible && doc.availabilityStatus);
              const isBusy = showOnline && doc.availabilityStatus === 'BUSY';
              const isOffline = showOnline && doc.availabilityStatus === 'OFFLINE';
              const feeQuote = isObatKeras
                ? doc.pricing?.obatKerasConsultation
                : doc.pricing?.liveConsultation;
              return (
                <ScrollReveal3D key={doc.doctorId} index={idx}>
                  <div className="cf-card-interactive flex h-full flex-col justify-between gap-3 rounded-lg border border-cf-border bg-cf-surface p-4 hover:border-cf-border-strong hover:shadow-card">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <Link
                          href={`/doctors/${doc.doctorId}`}
                          className="font-display text-base font-semibold text-cf-ink no-underline hover:text-cf-navy"
                        >
                          {doc.fullName}
                        </Link>
                        <p className="text-xs text-cf-muted">{doc.specialty.name}</p>
                      </div>
                      {showOnline ? (
                        <DoctorStatusBadge
                          status={doc.availabilityStatus}
                          activeChatCount={doc.activeChatCount}
                          maxActiveChats={doc.maxActiveChats}
                        />
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-cf-border pt-3">
                      <div>
                        <p className="text-[11px] font-medium text-cf-muted">
                          {isObatKeras ? 'Obat Keras Consultation Rate' : 'Live Consultation Rate'}
                        </p>
                        <div className="mt-0.5 text-sm">
                          <FeeDiscountDisplay
                            quote={feeQuote}
                            fallbackFeeIdr={isObatKeras ? doc.obatKerasChatFeeIdr : doc.generalChatFeeIdr}
                          />
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Link
                          href={`/doctors/${doc.doctorId}`}
                          className="rounded-pill border border-cf-border-strong bg-white px-3.5 py-1.5 text-xs font-semibold text-cf-navy no-underline hover:bg-cf-cyan/60"
                        >
                          View Profile
                        </Link>
                        {viewerIsDoctor ? (
                          <button
                            type="button"
                            disabled
                            data-testid={`drug-consult-disabled-${doc.doctorId}`}
                            className="inline-flex cursor-not-allowed items-center gap-1.5 rounded-pill border border-cf-border-strong bg-[#F1F5F9] px-3.5 py-1.5 text-xs font-semibold text-cf-muted"
                          >
                            <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Unavailable for doctor accounts</span>
                          </button>
                        ) : isBusy || isOffline ? (
                          <button
                            type="button"
                            disabled
                            className="inline-flex cursor-not-allowed items-center gap-1.5 rounded-pill border border-cf-border-strong bg-[#F1F5F9] px-3.5 py-1.5 text-xs font-semibold text-cf-muted"
                          >
                            <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{isBusy ? 'Busy (5/5)' : 'Offline'}</span>
                          </button>
                        ) : (
                          <Link
                            href={`/consultations/new?doctorId=${encodeURIComponent(doc.doctorId)}&type=${consultType}&productId=${encodeURIComponent(productId)}&lockedSpecialist=true&returnTo=${encodeURIComponent(`/pharmacy/${productSlug}#consult-specialist`)}`}
                            className="inline-flex items-center gap-1.5 rounded-pill bg-cf-sky px-3.5 py-1.5 text-xs font-semibold text-cf-navy no-underline hover:bg-cf-sky-hover"
                          >
                            <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Consult</span>
                          </Link>
                        )}
                      </div>
                    </div>
                  </div>
                </ScrollReveal3D>
              );
            })}
          </div>
        </LazySection>
      )}

      {pagination.totalPages > 1 ? (
        <nav
          aria-label="Recommended specialists pagination"
          className="mt-5 flex items-center justify-center gap-2"
        >
          <button
            type="button"
            disabled={loading || pagination.page <= 1}
            onClick={() => void loadPage(pagination.page - 1)}
            className="inline-flex items-center gap-1 rounded-pill border border-cf-border-strong bg-white px-3.5 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/60 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Previous</span>
          </button>
          <span className="px-2 font-mono text-xs text-cf-muted tabular-nums">
            Page {pagination.page} of {pagination.totalPages}
          </span>
          <button
            type="button"
            disabled={loading || pagination.page >= pagination.totalPages}
            onClick={() => void loadPage(pagination.page + 1)}
            className="inline-flex items-center gap-1 rounded-pill border border-cf-border-strong bg-white px-3.5 py-1.5 text-xs font-semibold text-cf-navy hover:bg-cf-cyan/60 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <span>Next</span>
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </nav>
      ) : null}
    </section>
  );
}
