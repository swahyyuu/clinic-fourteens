import { notFound, redirect } from 'next/navigation';
import { isMatchingAdminPrefix } from '@/lib/admin-prefix';

export const dynamic = 'force-dynamic';

export default async function AdminRootPage({
  params,
}: {
  params: Promise<{ adminPrefix: string }>;
}) {
  const { adminPrefix } = await params;
  let valid = false;
  try {
    valid = isMatchingAdminPrefix(adminPrefix);
  } catch {
    valid = false;
  }
  if (!valid) {
    notFound();
  }
  redirect(`/${adminPrefix}/overview`);
}
