'use client';

import { NotificationCenterView } from '@/components/notifications/NotificationCenterView';
import { CUSTOMER_NOTIFICATION_TABS } from '@/lib/tickets-notifications-api';

export default function AccountNotificationsPage() {
  return (
    <NotificationCenterView
      title="Notification Center"
      subtitle="Categorized updates for your orders, clinic appointments, live chats, Doctor Online alerts, tickets, and promotions."
      tabs={CUSTOMER_NOTIFICATION_TABS}
    />
  );
}
