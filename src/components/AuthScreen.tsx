import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  GraduationCap,
  Lock,
  Mail,
  Phone,
  ShieldCheck,
  User,
} from 'lucide-react';
import type { AuthFormErrors, StudentUser } from '../types';
import { validateAuthForm, validateVerificationCode } from '../utils/assignments';
import {
  checkRegistrationAvailability,
  loginLocalStudent,
  signUpLocalStudent,
} from '../utils/storage';
import { signInWithGoogle } from '../firebase';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { OfflineBanner, PWAInstallButton } from './PWAInstallButton';
import leaningWavingImg from '../assets/images/student_leaning_waving_1797256309568.jpg';

interface AuthScreenProps {
  onAuthenticated: (user: StudentUser) => void;
}

type AuthMode = 'login' | 'register';
type RegisterStep = 'details' | 'verify';

const REMEMBER_USERNAME_KEY = 'ontime_remembered_username';

function generateVerificationCode(): string {
  return String(Math.floor(100000 + Math.random() * 900000));
}

/**
 * Subtle translucent background study doodles (notebook, paper planes, soft stars)
 * matching the pastel sky-to-cream atmospheric canvas in image_cf3fa9a8.png.
 */
const PastelBackdropDoodles: React.FC = () => (
  <div
    aria-hidden="true"
    className="pointer-events-none absolute inset-0 overflow-hidden select-none"
  >
    {/* Soft atmospheric light orbs */}
    <div className="absolute -left-24 -top-24 h-[460px] w-[460px] rounded-full bg-[#C7E4FF]/55 blur-3xl" />
    <div className="absolute right-[-6%] top-[-10%] h-[420px] w-[420px] rounded-full bg-[#E6E4FF]/65 blur-3xl" />
    <div className="absolute -bottom-24 right-[-4%] h-[460px] w-[460px] rounded-full bg-[#FFECC8]/75 blur-3xl" />

    {/* Left outline spiral notebook */}
    <svg
      viewBox="0 0 120 140"
      className="absolute left-[4%] top-[14%] h-24 w-24 sm:h-32 sm:w-32 -rotate-12 text-[#A7CCF2]/60"
      fill="none"
    >
      <rect
        x="22"
        y="16"
        width="76"
        height="104"
        rx="10"
        stroke="currentColor"
        strokeWidth="3.5"
      />
      <rect
        x="42"
        y="36"
        width="38"
        height="18"
        rx="4"
        stroke="currentColor"
        strokeWidth="3"
      />
      {[30, 48, 66, 84, 102].map((y) => (
        <path
          key={y}
          d={`M12 ${y} C12 ${y - 5}, 26 ${y - 5}, 26 ${y}`}
          stroke="currentColor"
          strokeWidth="3.5"
          strokeLinecap="round"
        />
      ))}
    </svg>

    {/* Top-right lavender paper airplane + looped dashed flight trail */}
    <svg
      viewBox="0 0 180 220"
      className="hidden sm:block absolute right-[4%] top-[8%] h-48 w-40 text-[#B4B9EA]/75"
      fill="none"
    >
      <path
        d="M66 28 L142 52 L106 106 L94 74 Z"
        stroke="currentColor"
        strokeWidth="2.8"
        strokeLinejoin="round"
      />
      <path
        d="M142 52 L94 74"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <path
        d="M116 112 C136 146, 102 184, 72 172 C52 164, 62 140, 82 148 C100 156, 94 198, 56 212"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeDasharray="6 7"
        strokeLinecap="round"
      />
    </svg>

    {/* Bottom-right warm cream paper plane */}
    <svg
      viewBox="0 0 110 90"
      className="hidden sm:block absolute right-[6%] bottom-[10%] h-20 w-24 text-[#E6CE9E]/75"
      fill="none"
    >
      <path
        d="M18 48 L88 18 L66 72 L50 54 Z"
        stroke="currentColor"
        strokeWidth="2.6"
        strokeLinejoin="round"
      />
      <path
        d="M88 18 L50 54"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <path
        d="M12 68 L28 60 M22 76 L36 69"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
    </svg>

    {/* Subtle sparkles */}
    <svg
      viewBox="0 0 24 24"
      className="absolute left-[10%] bottom-[18%] h-5 w-5 text-white/80"
      fill="currentColor"
    >
      <path d="M12 2L14.2 9.8L22 12L14.2 14.2L12 22L9.8 14.2L2 12L9.8 9.8Z" />
    </svg>
    <div className="absolute right-[26%] top-[9%] h-2.5 w-2.5 rounded-full bg-white/80" />
    <div className="absolute left-[6%] bottom-[26%] h-3.5 w-3.5 rounded-full bg-white/60" />
  </div>
);

/**
 * Crisp educational icon badge in soft lavender matching the login card header.
 */
const PortalHeaderBadge: React.FC = () => (
  <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#ECEEFF] ring-1 ring-[#4F52E5]/10 shrink-0">
    <GraduationCap className="h-6 w-6 text-[#4F52E5]" aria-hidden="true" />
  </div>
);

/**
 * Displays the 3D animated student character leaning casually against
 * the left edge of the login card while waving cheerfully.
 */
const AnimatedStudentCharacter: React.FC = () => {
  const [imgFailed, setImgFailed] = useState(false);

  if (imgFailed) {
    return (
      <div className="flex md:h-[395px] md:w-[208px] lg:h-[465px] lg:w-[244px] items-center justify-center rounded-[28px] border-[5px] border-white bg-gradient-to-b from-[#EEF1FE] to-[#D9EEFF] p-6 text-center shadow-[0_24px_60px_rgba(79,82,229,0.16)]">
        <img
          src="/ontime-mascot-logo.svg"
          alt="OnTime student mascot"
          className="h-24 w-24 object-contain"
        />
      </div>
    );
  }

  return (
    <div className="animate-character-float character-lean-mask overflow-hidden">
      <img
        src={leaningWavingImg}
        alt="Animated student character leaning on login card and waving"
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className="block md:h-[395px] md:w-[208px] lg:h-[465px] lg:w-[244px] object-cover object-left select-none"
      />
    </div>
  );
};

export const AuthScreen: React.FC<AuthScreenProps> = ({ onAuthenticated }) => {
  const isOnline = useOnlineStatus();
  const [mode, setMode] = useState<AuthMode>('login');
  const [registerStep, setRegisterStep] = useState<RegisterStep>('details');

  const [username, setUsername] = useState(() => {
    try {
      return localStorage.getItem(REMEMBER_USERNAME_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const [rememberMe, setRememberMe] = useState(() => {
    try {
      return Boolean(localStorage.getItem(REMEMBER_USERNAME_KEY));
    } catch {
      return false;
    }
  });
  const [showHelpPanel, setShowHelpPanel] = useState(false);

  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [verificationCodeInput, setVerificationCodeInput] = useState('');
  const [expectedCode, setExpectedCode] = useState('');

  const [errors, setErrors] = useState<AuthFormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [googleLoading, setGoogleLoading] = useState(false);

  useEffect(() => {
    if (!rememberMe) {
      try {
        localStorage.removeItem(REMEMBER_USERNAME_KEY);
      } catch {
        // Ignore storage restrictions
      }
    }
  }, [rememberMe]);

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setRegisterStep('details');
    setErrors({});
    setFormError(null);
    setShowHelpPanel(false);
    setVerificationCodeInput('');
  };

  const handleLoginSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const validation = validateAuthForm('login', { username, password });
    setErrors(validation);
    if (Object.keys(validation).length > 0) {
      return;
    }

    const result = loginLocalStudent({ username, password });
    if (result.error) {
      setFormError(result.error);
      return;
    }
    if (result.user) {
      try {
        if (rememberMe) {
          localStorage.setItem(REMEMBER_USERNAME_KEY, username.trim());
        } else {
          localStorage.removeItem(REMEMBER_USERNAME_KEY);
        }
      } catch {
        // Ignore storage restrictions
      }
      onAuthenticated(result.user);
    }
  };

  const handleRegisterDetailsSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const validation = validateAuthForm('signup', {
      username,
      phone,
      email,
      password,
    });
    setErrors(validation);
    if (Object.keys(validation).length > 0) {
      return;
    }

    const duplicateError = checkRegistrationAvailability({ username, email });
    if (duplicateError) {
      setFormError(duplicateError);
      return;
    }

    setExpectedCode(generateVerificationCode());
    setVerificationCodeInput('');
    setRegisterStep('verify');
  };

  const handleVerifyCodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const codeError = validateVerificationCode(verificationCodeInput, expectedCode);
    if (codeError) {
      setErrors({ verificationCode: codeError });
      return;
    }

    setErrors({});
    const result = signUpLocalStudent({
      username,
      phone,
      email,
      password,
      verified: true,
    });
    if (result.error) {
      setFormError(result.error);
      return;
    }
    if (result.user) {
      onAuthenticated(result.user);
    }
  };

  const handleGoogleVerifyAndRegister = async () => {
    setFormError(null);
    if (!isOnline) {
      setFormError(
        'Google verification requires an internet connection. Use the 6-digit verification code below while offline.'
      );
      return;
    }

    setGoogleLoading(true);
    try {
      const googleUser = await signInWithGoogle();
      const verifiedEmail = googleUser.email || email.trim();

      const result = signUpLocalStudent({
        username,
        phone,
        email: verifiedEmail,
        password,
        verified: true,
        uidOverride: googleUser.uid,
        authProvider: 'google',
      });

      if (result.error) {
        setFormError(result.error);
        return;
      }

      if (result.user) {
        onAuthenticated(result.user);
      }
    } catch (error) {
      const msg =
        error instanceof Error
          ? error.message
          : 'Google verification was cancelled or could not complete.';
      setFormError(msg);
    } finally {
      setGoogleLoading(false);
    }
  };

  const headingTitle =
    mode === 'login'
      ? 'Student Login'
      : registerStep === 'details'
      ? 'Student Register'
      : 'Verify Account';

  const headingSubtitle =
    mode === 'login'
      ? 'Welcome back! Access your student dashboard'
      : registerStep === 'details'
      ? 'Verify phone and Google email to enter OnTime'
      : 'Confirm your 6-digit code or Google account';

  return (
    <div className="bg-login-pastel relative min-h-screen flex flex-col overflow-hidden">
      <OfflineBanner />
      <PastelBackdropDoodles />

      {/* Top Left OnTime Mascot Brand Corner */}
      <header className="relative z-20 mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-4 px-5 sm:px-8">
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/85 shadow-xs backdrop-blur-xs border border-white">
            <img
              src="/ontime-mascot-logo.svg"
              alt="OnTime logo"
              className="h-8 w-8 object-contain"
            />
          </div>
          <span className="font-display text-lg font-bold tracking-tight text-[#111827]">
            OnTime
          </span>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <PWAInstallButton />
        </div>
      </header>

      {/* Main Centered Stage with leaning & waving student character */}
      <main className="relative z-10 mx-auto flex w-full max-w-5xl flex-1 items-center justify-center px-4 pb-10 pt-2 sm:px-6">
        <div className="relative flex w-full max-w-[780px] items-center justify-center">
          {/* Student Character leaning flush on the left edge of the card */}
          <div className="hidden md:block relative z-20 -mr-1 shrink-0 pointer-events-none">
            <AnimatedStudentCharacter />
          </div>

          {/* Floating Rounded White Login Card */}
          <section className="relative z-10 w-full max-w-[440px] lg:max-w-[480px] rounded-[28px] bg-white px-6 py-8 sm:px-9 sm:py-10 shadow-[0_24px_64px_rgba(79,82,229,0.12)] ring-1 ring-slate-900/[0.04]">
            {/* Card Header Badge + Title */}
            <div className="flex items-center gap-3.5 mb-7">
              <PortalHeaderBadge />
              <div className="min-w-0">
                <h1 className="font-display text-[24px] sm:text-[28px] font-bold tracking-tight text-[#111827] leading-tight">
                  {headingTitle}
                </h1>
                <p className="mt-0.5 text-[13px] sm:text-sm text-[#6B7280]">
                  {headingSubtitle}
                </p>
              </div>
            </div>

            {mode === 'login' ? (
              <>
                {formError && (
                  <div
                    role="alert"
                    className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800"
                  >
                    {formError}
                  </div>
                )}

                <form onSubmit={handleLoginSubmit} noValidate className="space-y-4">
                  {/* Username */}
                  <div>
                    <label
                      htmlFor="login-username"
                      className="block text-[13px] font-semibold text-[#1F2937]"
                    >
                      Username
                    </label>
                    <div className="relative mt-1.5">
                      <User
                        className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9CA3AF]"
                        aria-hidden="true"
                      />
                      <input
                        id="login-username"
                        type="text"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="Enter your username or ID"
                        autoComplete="username"
                        aria-invalid={Boolean(errors.username)}
                        className={`block h-12 w-full rounded-xl border bg-white pl-10 pr-3.5 text-sm text-[#111827] placeholder:text-[#9CA3AF] transition-all duration-200 focus:outline-none focus:ring-4 ${
                          errors.username
                            ? 'border-red-400 focus:border-red-500 focus:ring-red-500/10'
                            : 'border-[#E2E8F0] hover:border-[#CBD5E1] focus:border-[#4F52E5] focus:ring-[#4F52E5]/12'
                        }`}
                      />
                    </div>
                    {errors.username && (
                      <p role="alert" className="mt-1.5 text-xs font-medium text-red-600">
                        {errors.username}
                      </p>
                    )}
                  </div>

                  {/* Password */}
                  <div>
                    <label
                      htmlFor="login-password"
                      className="block text-[13px] font-semibold text-[#1F2937]"
                    >
                      Password
                    </label>
                    <div className="relative mt-1.5">
                      <Lock
                        className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9CA3AF]"
                        aria-hidden="true"
                      />
                      <input
                        id="login-password"
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••"
                        autoComplete="current-password"
                        aria-invalid={Boolean(errors.password)}
                        className={`block h-12 w-full rounded-xl border bg-white pl-10 pr-11 text-sm text-[#111827] placeholder:text-[#9CA3AF] transition-all duration-200 focus:outline-none focus:ring-4 ${
                          errors.password
                            ? 'border-red-400 focus:border-red-500 focus:ring-red-500/10'
                            : 'border-[#E2E8F0] hover:border-[#CBD5E1] focus:border-[#4F52E5] focus:ring-[#4F52E5]/12'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-xl text-[#6B7280] hover:text-[#4F52E5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F52E5] transition-colors"
                      >
                        {showPassword ? (
                          <Eye className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <EyeOff className="h-4 w-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                    {errors.password && (
                      <p role="alert" className="mt-1.5 text-xs font-medium text-red-600">
                        {errors.password}
                      </p>
                    )}
                  </div>

                  {/* Remember me & Forgot password */}
                  <div className="flex items-center justify-between gap-3 pt-0.5 text-[13px]">
                    <label className="inline-flex min-h-[36px] items-center gap-2 cursor-pointer select-none text-[#4B5563] hover:text-[#111827] transition-colors">
                      <input
                        id="remember-me"
                        type="checkbox"
                        checked={rememberMe}
                        onChange={(e) => setRememberMe(e.target.checked)}
                        className="h-4 w-4 rounded border-[#CBD5E1] accent-[#4F52E5] focus:ring-[#4F52E5]"
                      />
                      <span>Remember me</span>
                    </label>

                    <button
                      type="button"
                      onClick={() => setShowHelpPanel((prev) => !prev)}
                      className="min-h-[36px] font-semibold text-[#4346D9] hover:text-[#3730A3] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F52E5] rounded px-1 whitespace-nowrap transition-colors"
                    >
                      Forgot password?
                    </button>
                  </div>

                  {showHelpPanel && (
                    <div className="rounded-xl border border-[#DDE0FF] bg-[#F5F6FF] p-3.5 text-xs text-[#374151] space-y-2">
                      <p className="leading-relaxed">
                        Sign in with the username and password saved on this device, or create a new verified student profile.
                      </p>
                      <button
                        type="button"
                        onClick={() => switchMode('register')}
                        className="font-semibold text-[#4346D9] hover:underline"
                      >
                        Register a new student account
                      </button>
                    </div>
                  )}

                  {/* Primary Sign In Button */}
                  <button
                    type="submit"
                    className="mt-1 h-12 w-full rounded-xl bg-[#4F52E5] px-4 text-[15px] font-semibold text-white shadow-[0_10px_24px_rgba(79,82,229,0.28)] hover:bg-[#4346D9] active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F52E5] focus-visible:ring-offset-2 transition-all duration-200"
                  >
                    Sign In
                  </button>
                </form>

                {/* Bottom Register Now Link */}
                <p className="mt-6 text-center text-[13px] text-[#4B5563]">
                  New student?{' '}
                  <button
                    type="button"
                    onClick={() => switchMode('register')}
                    className="font-semibold text-[#4346D9] hover:text-[#3730A3] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F52E5] rounded px-1 transition-colors"
                  >
                    Register Now
                  </button>
                </p>
              </>
            ) : registerStep === 'details' ? (
              <>
                {formError && (
                  <div
                    role="alert"
                    className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800"
                  >
                    {formError}
                  </div>
                )}

                <form onSubmit={handleRegisterDetailsSubmit} noValidate className="space-y-3.5">
                  <div>
                    <label
                      htmlFor="reg-username"
                      className="block text-[13px] font-semibold text-[#111827]"
                    >
                      Username
                    </label>
                    <div className="relative mt-1">
                      <User
                        className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9CA3AF]"
                        aria-hidden="true"
                      />
                      <input
                        id="reg-username"
                        type="text"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="jordan.kim"
                        autoComplete="username"
                        aria-invalid={Boolean(errors.username)}
                        className={`block h-11 w-full rounded-xl border bg-white pl-10 pr-3.5 text-sm text-[#111827] placeholder:text-[#9CA3AF] transition-all duration-200 focus:outline-none focus:ring-4 ${
                          errors.username
                            ? 'border-red-400 focus:border-red-500 focus:ring-red-500/10'
                            : 'border-[#E2E8F0] hover:border-[#CBD5E1] focus:border-[#4F52E5] focus:ring-[#4F52E5]/12'
                        }`}
                      />
                    </div>
                    {errors.username && (
                      <p role="alert" className="mt-1 text-xs font-medium text-red-600">
                        {errors.username}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="reg-phone"
                      className="block text-[13px] font-semibold text-[#111827]"
                    >
                      Phone number
                    </label>
                    <div className="relative mt-1">
                      <Phone
                        className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9CA3AF]"
                        aria-hidden="true"
                      />
                      <input
                        id="reg-phone"
                        type="tel"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="+1 555 234 5678"
                        autoComplete="tel"
                        aria-invalid={Boolean(errors.phone)}
                        className={`block h-11 w-full rounded-xl border bg-white pl-10 pr-3.5 text-sm text-[#111827] placeholder:text-[#9CA3AF] transition-all duration-200 focus:outline-none focus:ring-4 ${
                          errors.phone
                            ? 'border-red-400 focus:border-red-500 focus:ring-red-500/10'
                            : 'border-[#E2E8F0] hover:border-[#CBD5E1] focus:border-[#4F52E5] focus:ring-[#4F52E5]/12'
                        }`}
                      />
                    </div>
                    {errors.phone && (
                      <p role="alert" className="mt-1 text-xs font-medium text-red-600">
                        {errors.phone}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="reg-email"
                      className="block text-[13px] font-semibold text-[#111827]"
                    >
                      Google email
                    </label>
                    <div className="relative mt-1">
                      <Mail
                        className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9CA3AF]"
                        aria-hidden="true"
                      />
                      <input
                        id="reg-email"
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="student@gmail.com"
                        autoComplete="email"
                        aria-invalid={Boolean(errors.email)}
                        className={`block h-11 w-full rounded-xl border bg-white pl-10 pr-3.5 text-sm text-[#111827] placeholder:text-[#9CA3AF] transition-all duration-200 focus:outline-none focus:ring-4 ${
                          errors.email
                            ? 'border-red-400 focus:border-red-500 focus:ring-red-500/10'
                            : 'border-[#E2E8F0] hover:border-[#CBD5E1] focus:border-[#4F52E5] focus:ring-[#4F52E5]/12'
                        }`}
                      />
                    </div>
                    {errors.email && (
                      <p role="alert" className="mt-1 text-xs font-medium text-red-600">
                        {errors.email}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="reg-password"
                      className="block text-[13px] font-semibold text-[#111827]"
                    >
                      Password
                    </label>
                    <div className="relative mt-1">
                      <Lock
                        className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9CA3AF]"
                        aria-hidden="true"
                      />
                      <input
                        id="reg-password"
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="At least 6 characters"
                        autoComplete="new-password"
                        aria-invalid={Boolean(errors.password)}
                        className={`block h-11 w-full rounded-xl border bg-white pl-10 pr-11 text-sm text-[#111827] placeholder:text-[#9CA3AF] transition-all duration-200 focus:outline-none focus:ring-4 ${
                          errors.password
                            ? 'border-red-400 focus:border-red-500 focus:ring-red-500/10'
                            : 'border-[#E2E8F0] hover:border-[#CBD5E1] focus:border-[#4F52E5] focus:ring-[#4F52E5]/12'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-xl text-[#6B7280] hover:text-[#4F52E5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F52E5] transition-colors"
                      >
                        {showPassword ? (
                          <Eye className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <EyeOff className="h-4 w-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                    {errors.password && (
                      <p role="alert" className="mt-1 text-xs font-medium text-red-600">
                        {errors.password}
                      </p>
                    )}
                  </div>

                  <button
                    type="submit"
                    className="mt-1 h-12 w-full rounded-xl bg-[#4F52E5] px-4 text-[15px] font-semibold text-white shadow-[0_10px_24px_rgba(79,82,229,0.28)] hover:bg-[#4346D9] active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F52E5] focus-visible:ring-offset-2 transition-all duration-200"
                  >
                    Continue to verification
                  </button>
                </form>

                <p className="mt-5 text-center text-[13px] text-[#4B5563]">
                  Already have an account?{' '}
                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className="font-semibold text-[#4346D9] hover:text-[#3730A3] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F52E5] rounded px-1 transition-colors"
                  >
                    Sign In
                  </button>
                </p>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setRegisterStep('details');
                    setErrors({});
                    setFormError(null);
                  }}
                  className="inline-flex min-h-[32px] items-center gap-1.5 text-xs font-medium text-[#6B7280] hover:text-[#111827] transition-colors"
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Edit details</span>
                </button>

                <div className="mt-3 space-y-1.5 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] p-3 text-xs text-[#374151]">
                  <div className="flex items-center gap-2">
                    <Phone className="h-3.5 w-3.5 text-[#6B7280] shrink-0" aria-hidden="true" />
                    <span className="font-medium text-[#111827]">{phone}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Mail className="h-3.5 w-3.5 text-[#6B7280] shrink-0" aria-hidden="true" />
                    <span className="font-medium text-[#111827] break-all">{email}</span>
                  </div>
                </div>

                {formError && (
                  <div
                    role="alert"
                    className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800"
                  >
                    {formError}
                  </div>
                )}

                <div className="mt-3 rounded-xl border border-[#DDE0FF] bg-[#ECEEFF]/75 p-3">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#4346D9]">
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>On-device verification code</span>
                  </div>
                  <p
                    data-testid="generated-verification-code"
                    className="mt-0.5 font-mono text-lg font-bold tracking-[0.2em] text-[#1E1B4B] tabular-nums"
                  >
                    {expectedCode}
                  </p>
                </div>

                <form onSubmit={handleVerifyCodeSubmit} noValidate className="mt-3 space-y-3">
                  <div>
                    <label
                      htmlFor="verify-code"
                      className="block text-[13px] font-semibold text-[#111827]"
                    >
                      Verification code
                    </label>
                    <input
                      id="verify-code"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={verificationCodeInput}
                      onChange={(e) => setVerificationCodeInput(e.target.value)}
                      placeholder="Enter 6-digit code"
                      aria-invalid={Boolean(errors.verificationCode)}
                      className="mt-1 block h-11 w-full rounded-xl border border-[#E5E7EB] bg-white px-3.5 text-sm tracking-widest text-[#111827] placeholder:tracking-normal placeholder:text-[#9CA3AF] focus:border-[#4F52E5] focus:outline-none focus:ring-4 focus:ring-[#4F52E5]/10"
                    />
                    {errors.verificationCode && (
                      <p role="alert" className="mt-1 text-xs font-medium text-red-600">
                        {errors.verificationCode}
                      </p>
                    )}
                  </div>

                  <button
                    type="submit"
                    className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#4F52E5] px-4 text-sm font-semibold text-white shadow-[0_8px_20px_rgba(79,82,229,0.24)] hover:bg-[#4346D9] transition-colors"
                  >
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    <span>Verify &amp; enter app</span>
                  </button>
                </form>

                <div className="my-3 flex items-center gap-2">
                  <div className="h-px flex-1 bg-[#E5E7EB]" />
                  <span className="text-[11px] text-[#6B7280]">or verify online</span>
                  <div className="h-px flex-1 bg-[#E5E7EB]" />
                </div>

                <button
                  type="button"
                  onClick={() => {
                    void handleGoogleVerifyAndRegister();
                  }}
                  disabled={googleLoading}
                  className="flex h-11 w-full items-center justify-center gap-2.5 rounded-xl border border-[#E5E7EB] bg-white px-4 text-xs font-semibold text-[#111827] hover:bg-[#F9FAFB] disabled:opacity-60 transition-colors"
                >
                  <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
                    />
                  </svg>
                  <span>
                    {googleLoading ? 'Verifying Google account...' : 'Verify Google email with Google'}
                  </span>
                </button>
              </>
            )}
          </section>
        </div>
      </main>
    </div>
  );
};
