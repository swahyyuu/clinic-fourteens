'use client';

import { NotificationCenterView } from '@/components/notifications/NotificationCenterView';
import { DOCTOR_NOTIFICATION_TABS } from '@/lib/tickets-notifications-api';

export default function DoctorNotificationsPage() {
  return (
    <NotificationCenterView
      title="Doctor Notifications"
      subtitle="Real-time alerts for your active live chats, 30-minute clinic appointment queue, and system notices."
      tabs={DOCTOR_NOTIFICATION_TABS}
    />
  );
}
