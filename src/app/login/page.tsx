import type { Metadata } from 'next'
import { LoginForm } from '@/components/auth/login-form'
import { LocaleSwitcher } from '@/components/i18n/locale-switcher'
import { ClearOfflinePages } from '@/components/pwa/offline-pages'
import { getTranslator } from '@/lib/i18n/server'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslator()
  return { title: t('meta.login.title') }
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  const t = await getTranslator()
  const resetLinkInvalid = (await searchParams).reset === 'invalid'
  return (
    <main className="auth-page">
      <ClearOfflinePages />
      <section className="auth-story">
        <div className="brand">
          <div className="brand-mark">≈</div>
          <div>
            <strong>{t('brand.name')}</strong>
            <small>{t('brand.tagline')}</small>
          </div>
        </div>
        <div>
          <span className="hero-kicker">{t('loginPage.kicker')}</span>
          <h1>{t('loginPage.heading')}</h1>
          <p>{t('loginPage.intro')}</p>
        </div>
        <small>{t('loginPage.islands')}</small>
      </section>
      <section className="auth-form-wrap">
        <div className="auth-locale">
          <LocaleSwitcher />
        </div>
        {resetLinkInvalid ? (
          <p className="auth-notice" role="alert">
            {t('loginPage.resetLinkInvalid')}
          </p>
        ) : null}
        <LoginForm />
      </section>
    </main>
  )
}
