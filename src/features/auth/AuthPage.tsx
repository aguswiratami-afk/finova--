import React, {useState} from 'react';
import {zodResolver} from '@hookform/resolvers/zod';
import {Building2, Eye, Globe, Lock, Moon, Play, ShieldCheck, Sun} from 'lucide-react';
import {useForm} from 'react-hook-form';
import {useToast} from '@/src/components/feedback/ToastContext';
import {Button} from '@/src/components/ui/Button';
import {Card, CardContent} from '@/src/components/ui/Card';
import {FormField} from '@/src/components/ui/FormField';
import {Input} from '@/src/components/ui/Input';
import {Select} from '@/src/components/ui/Select';
import {DEMO_COMPANY_IDS} from '@/src/config/demo';
import {useAuth} from '@/src/features/auth/AuthContext';
import {useTheme} from '@/src/features/theme/ThemeContext';
import {useI18n} from '@/src/i18n/I18nContext';
import {ApiClientError} from '@/src/lib/api-client';
import {
  loginSchema,
  registerSchema,
  type LoginInput,
  type RegisterInput,
} from '@/src/lib/validation/auth';

export function AuthPage() {
  const {login, register: registerCompany, loginDevSample, authMode, devSampleEnabled} = useAuth();
  const {locale, setLocale, t} = useI18n();
  const {theme, toggleTheme} = useTheme();
  const {pushToast} = useToast();

  const [tab, setTab] = useState<'signin' | 'register'>('signin');
  const [serverError, setServerError] = useState<string | null>(null);
  const [devLoading, setDevLoading] = useState<'cfo' | 'readonly' | null>(null);

  const loginForm = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: {email: '', password: ''},
  });

  const registerForm = useForm<RegisterInput>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      full_name: '',
      email: '',
      password: '',
      company_name: '',
      company_code: '',
      base_currency: 'IDR',
      default_locale: 'id',
    },
  });

  const handleLogin = loginForm.handleSubmit(async (values) => {
    setServerError(null);
    try {
      await login(values);
      pushToast({title: t.auth.signInButton, variant: 'success'});
    } catch (err) {
      setServerError(err instanceof ApiClientError ? err.message : t.errors.unauthorized);
    }
  });

  const handleRegister = registerForm.handleSubmit(async (values) => {
    setServerError(null);
    try {
      await registerCompany(values);
      pushToast({title: t.auth.registerButton, variant: 'success'});
    } catch (err) {
      setServerError(err instanceof ApiClientError ? err.message : t.errors.unauthorized);
    }
  });

  const handleDevSample = async (companyId: string, roleKey: 'cfo' | 'readonly') => {
    setServerError(null);
    setDevLoading(roleKey);
    try {
      await loginDevSample(companyId);
      pushToast({
        title: roleKey === 'cfo' ? t.auth.devSampleButton : t.auth.devSampleReadOnlyButton,
        variant: 'info',
      });
    } catch (err) {
      setServerError(err instanceof ApiClientError ? err.message : t.errors.unauthorized);
    } finally {
      setDevLoading(null);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 dark:bg-slate-950">
      <header className="flex items-center justify-between border-b border-slate-200 bg-white px-6 py-3.5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0F2942] text-white dark:bg-sky-500 dark:text-slate-950">
            <Building2 className="h-4 w-4" />
          </div>
          <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 dark:text-white">
            {t.brand.name}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setLocale(locale === 'id' ? 'en' : 'id')}
            aria-label={t.common.language}
          >
            <Globe className="h-4 w-4" />
            <span>{locale === 'id' ? 'ID' : 'EN'}</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? t.common.lightMode : t.common.darkMode}
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </Button>
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-5xl flex-1 grid-cols-1 items-center gap-10 px-6 py-10 lg:grid-cols-12">
        <section className="space-y-6 lg:col-span-5">
          <div className="space-y-3">
            <p className="text-xs font-semibold text-[#0F2942] dark:text-sky-400">
              Enterprise FP&amp;A &amp; Financial Control
            </p>
            <h1 className="text-3xl font-bold tracking-tight text-slate-900 dark:text-white [text-wrap:balance]">
              {t.brand.tagline}
            </h1>
            <p className="text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              {tab === 'signin' ? t.auth.signInSubtitle : t.auth.registerSubtitle}
            </p>
          </div>

          <div className="space-y-3 border-t border-slate-200 pt-5 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-400">
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#0F2942] dark:text-sky-400" />
              <span>Multi-Company Tenant Isolation · Signed HttpOnly Context</span>
            </div>
            <div className="flex items-start gap-2.5">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#0F2942] dark:text-sky-400" />
              <span>
                {authMode === 'supabase'
                  ? t.auth.supabaseLiveNote
                  : 'Decimal-Safe Arithmetic · Bilingual id-ID / en-US'}
              </span>
            </div>
          </div>
        </section>

        <section className="lg:col-span-7">
          <Card>
            <CardContent className="space-y-5 p-6">
              {devSampleEnabled ? (
                <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/90 p-4 dark:border-slate-700 dark:bg-slate-800/60">
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      {t.auth.devSampleHeading}
                    </p>
                    <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                      {t.auth.devSampleNote}
                    </p>
                  </div>
                  <div className="grid grid-cols-1 gap-2.5">
                    <Button
                      type="button"
                      variant="primary"
                      className="h-auto min-h-10 w-full justify-start whitespace-normal py-2.5 text-left"
                      loading={devLoading === 'cfo'}
                      disabled={devLoading !== null}
                      onClick={() => handleDevSample(DEMO_COMPANY_IDS.CFO_MANUFACTURING, 'cfo')}
                    >
                      <Play className="h-4 w-4 shrink-0" />
                      <span>{t.auth.devSampleButton}</span>
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="h-auto min-h-10 w-full justify-start whitespace-normal py-2.5 text-left"
                      loading={devLoading === 'readonly'}
                      disabled={devLoading !== null}
                      onClick={() => handleDevSample(DEMO_COMPANY_IDS.READONLY_RETAIL, 'readonly')}
                    >
                      <Eye className="h-4 w-4 shrink-0" />
                      <span>{t.auth.devSampleReadOnlyButton}</span>
                    </Button>
                  </div>
                </div>
              ) : null}

              <div
                role="tablist"
                className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'signin'}
                  onClick={() => {
                    setTab('signin');
                    setServerError(null);
                  }}
                  className={`rounded-md py-2 text-xs font-semibold transition-colors cursor-pointer ${
                    tab === 'signin'
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  {t.auth.tabSignIn}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'register'}
                  onClick={() => {
                    setTab('register');
                    setServerError(null);
                  }}
                  className={`rounded-md py-2 text-xs font-semibold transition-colors cursor-pointer ${
                    tab === 'register'
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  {t.auth.tabRegister}
                </button>
              </div>

              {serverError ? (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300"
                >
                  {serverError}
                </div>
              ) : null}

              {tab === 'signin' ? (
                <form onSubmit={handleLogin} className="space-y-4" noValidate>
                  <FormField
                    id="signin-email"
                    label={t.auth.emailLabel}
                    required
                    error={loginForm.formState.errors.email?.message}
                  >
                    <Input
                      id="signin-email"
                      type="email"
                      autoComplete="email"
                      placeholder={t.auth.emailPlaceholder}
                      hasError={Boolean(loginForm.formState.errors.email)}
                      {...loginForm.register('email')}
                    />
                  </FormField>

                  <FormField
                    id="signin-password"
                    label={t.auth.passwordLabel}
                    required
                    error={loginForm.formState.errors.password?.message}
                  >
                    <Input
                      id="signin-password"
                      type="password"
                      autoComplete="current-password"
                      placeholder={t.auth.passwordPlaceholder}
                      hasError={Boolean(loginForm.formState.errors.password)}
                      {...loginForm.register('password')}
                    />
                  </FormField>

                  <Button
                    type="submit"
                    className="w-full"
                    loading={loginForm.formState.isSubmitting}
                  >
                    {t.auth.signInButton}
                  </Button>
                </form>
              ) : (
                <form onSubmit={handleRegister} className="space-y-4" noValidate>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <FormField
                      id="reg-fullname"
                      label={t.auth.fullNameLabel}
                      required
                      error={registerForm.formState.errors.full_name?.message}
                    >
                      <Input
                        id="reg-fullname"
                        placeholder={t.auth.fullNamePlaceholder}
                        hasError={Boolean(registerForm.formState.errors.full_name)}
                        {...registerForm.register('full_name')}
                      />
                    </FormField>
                    <FormField
                      id="reg-email"
                      label={t.auth.emailLabel}
                      required
                      error={registerForm.formState.errors.email?.message}
                    >
                      <Input
                        id="reg-email"
                        type="email"
                        placeholder={t.auth.emailPlaceholder}
                        hasError={Boolean(registerForm.formState.errors.email)}
                        {...registerForm.register('email')}
                      />
                    </FormField>
                  </div>

                  <FormField
                    id="reg-password"
                    label={t.auth.passwordLabel}
                    required
                    error={registerForm.formState.errors.password?.message}
                  >
                    <Input
                      id="reg-password"
                      type="password"
                      placeholder={t.auth.passwordPlaceholder}
                      hasError={Boolean(registerForm.formState.errors.password)}
                      {...registerForm.register('password')}
                    />
                  </FormField>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <FormField
                      id="reg-company-name"
                      label={t.auth.companyNameLabel}
                      required
                      error={registerForm.formState.errors.company_name?.message}
                    >
                      <Input
                        id="reg-company-name"
                        placeholder={t.auth.companyNamePlaceholder}
                        hasError={Boolean(registerForm.formState.errors.company_name)}
                        {...registerForm.register('company_name')}
                      />
                    </FormField>

                    <FormField
                      id="reg-company-code"
                      label={t.auth.companyCodeLabel}
                      required
                      error={registerForm.formState.errors.company_code?.message}
                    >
                      <Input
                        id="reg-company-code"
                        placeholder={t.auth.companyCodePlaceholder}
                        hasError={Boolean(registerForm.formState.errors.company_code)}
                        {...registerForm.register('company_code')}
                      />
                    </FormField>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <FormField
                      id="reg-currency"
                      label={t.auth.baseCurrencyLabel}
                      required
                      error={registerForm.formState.errors.base_currency?.message}
                    >
                      <Select id="reg-currency" {...registerForm.register('base_currency')}>
                        <option value="IDR">IDR — Indonesian Rupiah</option>
                        <option value="USD">USD — US Dollar</option>
                        <option value="SGD">SGD — Singapore Dollar</option>
                        <option value="EUR">EUR — Euro</option>
                      </Select>
                    </FormField>

                    <FormField
                      id="reg-locale"
                      label={t.auth.defaultLocaleLabel}
                      required
                      error={registerForm.formState.errors.default_locale?.message}
                    >
                      <Select id="reg-locale" {...registerForm.register('default_locale')}>
                        <option value="id">Bahasa Indonesia (id-ID)</option>
                        <option value="en">English (en-US)</option>
                      </Select>
                    </FormField>
                  </div>

                  <Button
                    type="submit"
                    className="w-full"
                    loading={registerForm.formState.isSubmitting}
                  >
                    {t.auth.registerButton}
                  </Button>
                </form>
              )}
            </CardContent>
          </Card>
        </section>
      </main>
    </div>
  );
}
