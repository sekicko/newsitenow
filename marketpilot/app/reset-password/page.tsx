import { ResetPasswordForm } from '@/components/auth/reset-password-form';
import { BrandName } from '@/components/brand-provider';

export default function ResetPasswordPage() {
  return (
    <main className="auth-page">
      <a className="auth-page-brand" href="/"><BrandName /></a>
      <ResetPasswordForm />
    </main>
  );
}
