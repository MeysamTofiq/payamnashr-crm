import { requireIdentityPage, identityService } from '@/server/identity';
import { csrfToken } from '@/identity/password';
import { PreferencesForm } from '../../components/identity-forms';
import { IdentityNavigation } from '../../components/identity-navigation';

export const metadata = { title: 'تنظیمات نمایش' };
export default async function PreferencesPage() {
  const context = await requireIdentityPage();
  const preferences = await (await identityService()).preferences(context);
  return <main id="main" className="identity-page"><IdentityNavigation context={context} /><h1>تنظیمات نمایش</h1>
    <section className="card settings-card"><PreferencesForm {...preferences} csrf={csrfToken(context.token)} /></section>
  </main>;
}
