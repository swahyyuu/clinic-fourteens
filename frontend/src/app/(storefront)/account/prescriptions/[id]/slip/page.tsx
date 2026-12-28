import { PickupSlipClient } from './PickupSlipClient';

export const dynamic = 'force-dynamic';

export default async function PrescriptionPickupSlipPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <PickupSlipClient prescriptionId={id} />;
}
