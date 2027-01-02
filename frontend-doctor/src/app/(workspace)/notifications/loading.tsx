import { SkeletonTable } from '@/components/ui/UiStates';

export default function DoctorNotificationsLoading() {
  return <SkeletonTable rows={5} label="Loading notifications" />;
}
