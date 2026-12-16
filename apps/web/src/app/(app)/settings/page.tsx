import { redirect } from 'next/navigation';

/** Settings has no landing page of its own; your own details is the one everyone can reach. */
export default function SettingsIndex() {
  redirect('/settings/profile');
}
