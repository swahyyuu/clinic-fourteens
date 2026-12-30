import { redirect } from 'next/navigation';
import { fetchServerSessionUser } from '@/lib/server-auth';

export const dynamic = 'force-dynamic';

/**
 * Top-level /appointments entry route: sends authenticated customers/doctors
 * straight to their appointments history and guests to login with return target.
 */
export default async function AppointmentsEntryPage() {
  const user = await fetchServerSessionUser();
  if (!user) {
    redirect('/login?next=%2Faccount%2Fappointments');
  }
  redirect('/account/appointments');
}
