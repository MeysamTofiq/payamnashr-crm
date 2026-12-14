import { requireIdentityPage } from '@/server/identity';
import { csrfToken } from '@/identity/password';
import { PasswordForm, LogoutButton } from '../../components/identity-forms';
import { IdentityNavigation } from '../../components/identity-navigation';

export const metadata = { title: 'تغییر رمز' };
export default async function PasswordPage() {
  const context = await requireIdentityPage(true), csrf = csrfToken(context.token);
  return <main id="main" className="identity-page">{!context.user.mustChangePassword && <IdentityNavigation context={context} />}
    <h1>تغییر رمز حساب</h1><section className="card settings-card"><PasswordForm csrf={csrf} required={context.user.mustChangePassword} />
      {context.user.mustChangePassword && <LogoutButton csrf={csrf} />}</section>
  </main>;
}
