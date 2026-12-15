import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  GraduationCap,
  Lock,
  Mail,
  MailCheck,
  Phone,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  User,
} from 'lucide-react';
import type { AuthFormErrors, StudentUser } from '../types';
import { generateCaptchaText, validateAuthForm } from '../utils/assignments';
import {
  checkRegistrationAvailability,
  DEMO_STUDENT_PASS,
  DEMO_STUDENT_USERNAME,
  loginLocalStudent,
  markLocalStudentVerified,
  signUpLocalStudent,
} from '../utils/storage';
import { signInWithGoogle } from '../firebase';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { OfflineBanner, PWAInstallButton } from './PWAInstallButton';
import leaningWavingImg from '../assets/images/student_leaning_waving_1797256309568.jpg';

interface AuthScreenProps {
  onAuthenticated: (user: StudentUser) => void;
}

type AuthMode = 'login' | 'register' | 'verify-email';

const REMEMBER_USERNAME_KEY = 'ontime_remembered_username';

const CAPTCHA_PALETTE = ['#312E81', '#4338CA', '#1E40AF', '#4F46E5', '#3730A3'];

/**
 * Subtle translucent background study doodles (notebook, paper planes, soft stars).
 */
const PastelBackdropDoodles: React.FC = () => (
  <div
    aria-hidden="true"
    className="pointer-events-none absolute inset-0 overflow-hidden select-none"
  >
    <div className="absolute -left-24 -top-24 h-[420px] w-[420px] rounded-full bg-[#C7E4FF]/55 blur-3xl" />
    <div className="absolute right-[-6%] top-[-10%] h-[380px] w-[380px] rounded-full bg-[#E6E4FF]/65 blur-3xl" />
    <div className="absolute -bottom-24 right-[-4%] h-[420px] w-[420px] rounded-full bg-[#FFECC8]/75 blur-3xl" />

    <svg
      viewBox="0 0 120 140"
      className="hidden sm:block absolute left-[4%] top-[14%] h-24 w-24 sm:h-32 sm:w-32 -rotate-12 text-[#A7CCF2]/60"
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

    <svg
      viewBox="0 0 24 24"
      className="absolute left-[10%] bottom-[18%] h-4 w-4 sm:h-5 sm:w-5 text-white/80"
      fill="currentColor"
    >
      <path d="M12 2L14.2 9.8L22 12L14.2 14.2L12 22L9.8 14.2L2 12L9.8 9.8Z" />
    </svg>
    <div className="absolute right-[26%] top-[9%] h-2.5 w-2.5 rounded-full bg-white/80" />
    <div className="absolute left-[6%] bottom-[26%] h-3 w-3 rounded-full bg-white/60" />
  </div>
);

/**
 * Crisp educational icon badge in soft lavender matching the login card header.
 */
const PortalHeaderBadge: React.FC<{ isEmailVerify?: boolean }> = ({ isEmailVerify }) => (
  <div className="flex h-8 w-8 sm:h-11 sm:w-11 items-center justify-center rounded-lg sm:rounded-xl bg-[#ECEEFF] ring-1 ring-[#4F52E5]/10 shrink-0">
    {isEmailVerify ? (
      <MailCheck className="h-4 w-4 sm:h-5 sm:w-5 text-[#4F52E5]" aria-hidden="true" />
    ) : (
      <GraduationCap className="h-4 w-4 sm:h-5 sm:w-5 text-[#4F52E5]" aria-hidden="true" />
    )}
  </div>
);

/**
 * Mobile-only character view: upper half of the student peeking up from behind
 * the top edge of the solid opaque login card with his waving hand visible.
 */
const MobilePeekingStudentCharacter: React.FC = () => {
  const [imgFailed, setImgFailed] = useState(false);

  if (imgFailed) {
    return (
      <div className="flex h-20 w-24 items-center justify-center rounded-t-2xl border-2 border-white bg-[#EEF1FE] p-2">
        <img
          src="/ontime-mascot-logo.svg"
          alt="OnTime student mascot"
          className="h-12 w-12 object-contain"
        />
      </div>
    );
  }

  return (
    <div className="animate-character-float character-peek-mask h-[168px] w-[192px] overflow-hidden select-none">
      <img
        src={leaningWavingImg}
        alt="Animated student character waving above login card"
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className="block w-[256px] max-w-none -ml-[20px] -mt-[8px] select-none"
      />
    </div>
  );
};

/**
 * Tablet & laptop character view: full 3D animated student leaning casually
 * against the left edge of the login card while waving cheerfully.
 */
const AnimatedStudentCharacter: React.FC = () => {
  const [imgFailed, setImgFailed] = useState(false);

  if (imgFailed) {
    return (
      <div className="flex md:h-[430px] md:w-[222px] lg:h-[500px] lg:w-[258px] items-center justify-center rounded-[28px] border-4 border-white bg-gradient-to-b from-[#EEF1FE] to-[#D9EEFF] p-6 text-center shadow-[0_24px_60px_rgba(79,82,229,0.16)]">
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
        className="block md:h-[430px] md:w-[222px] lg:h-[500px] lg:w-[258px] object-cover object-left select-none"
      />
    </div>
  );
};

interface CaptchaFieldProps {
  inputId: string;
  challenge: string;
  value: string;
  error?: string;
  onChange: (value: string) => void;
  onRefresh: () => void;
}

/**
 * Interactive visual SVG CAPTCHA challenge with distortion strokes, per-character
 * rotation, a refresh control, and an accessible input field.
 */
const CaptchaField: React.FC<CaptchaFieldProps> = ({
  inputId,
  challenge,
  value,
  error,
  onChange,
  onRefresh,
}) => {
  const chars = challenge.split('');

  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={inputId}
          className="block text-[11px] sm:text-[13px] font-semibold text-[#1F2937]"
        >
          Security CAPTCHA
        </label>
        <span className="text-[10px] sm:text-[11px] text-[#6B7280]">Case-insensitive</span>
      </div>

      <div className="mt-1 flex items-center gap-1.5 sm:gap-2">
        <div
          data-testid="captcha-challenge"
          className="flex h-8 sm:h-10 flex-1 items-center justify-center overflow-hidden rounded-lg sm:rounded-xl border border-[#D8DCF6] bg-gradient-to-r from-[#F4F6FF] via-[#FAF8FF] to-[#FFF7E8] select-none"
        >
          <svg
            viewBox="0 0 180 44"
            className="h-full w-full max-w-[180px]"
            role="img"
            aria-label="Visual CAPTCHA security challenge"
          >
            <path
              d="M6 12 Q48 3 92 16 T174 11"
              fill="none"
              stroke="#C7CCF4"
              strokeWidth="1.4"
            />
            <path
              d="M8 33 Q58 41 104 28 T172 34"
              fill="none"
              stroke="#D8C8F2"
              strokeWidth="1.3"
            />
            <line
              x1="16"
              y1="24"
              x2="164"
              y2="19"
              stroke="#C5CBEF"
              strokeWidth="1"
              strokeDasharray="4 4"
            />
            <circle cx="28" cy="9" r="1.4" fill="#9CA8EC" />
            <circle cx="94" cy="36" r="1.5" fill="#A5B4FC" />
            <circle cx="152" cy="11" r="1.3" fill="#C4B5FD" />

            {chars.map((char, idx) => {
              const charCode = char.charCodeAt(0);
              const angle = ((charCode + idx * 7) % 24) - 12;
              const yOffset = ((charCode + idx * 3) % 7) - 3;
              const x = 22 + idx * 33;
              const y = 29 + yOffset;
              const color = CAPTCHA_PALETTE[(charCode + idx) % CAPTCHA_PALETTE.length];

              return (
                <text
                  key={`${idx}-${char}`}
                  x={x}
                  y={y}
                  fill={color}
                  fontSize="22"
                  fontWeight="800"
                  fontFamily="var(--font-mono), ui-monospace, monospace"
                  textAnchor="middle"
                  transform={`rotate(${angle} ${x} ${y - 6})`}
                >
                  {char}
                </text>
              );
            })}
          </svg>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          aria-label="Refresh CAPTCHA"
          title="Refresh CAPTCHA"
          className="flex h-8 w-8 sm:h-10 sm:w-10 shrink-0 items-center justify-center rounded-lg sm:rounded-xl border border-[#E2E8F0] bg-white text-[#4F52E5] hover:border-[#C7D2FE] hover:bg-[#F5F7FF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F52E5] transition-colors"
        >
          <RefreshCw className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="relative mt-1.5">
        <ShieldCheck
          className="pointer-events-none absolute left-2.5 sm:left-3.5 top-1/2 h-3.5 w-3.5 sm:h-4 sm:w-4 -translate-y-1/2 text-[#9CA3AF]"
          aria-hidden="true"
        />
        <input
          id={inputId}
          type="text"
          maxLength={5}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Type the 5 characters above"
          autoComplete="off"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={Boolean(error)}
          className={`block h-8 sm:h-10 w-full rounded-lg sm:rounded-xl border bg-white pl-8 sm:pl-10 pr-3 text-xs sm:text-sm font-medium uppercase tracking-[0.16em] text-[#111827] placeholder:normal-case placeholder:tracking-normal placeholder:font-normal placeholder:text-[#9CA3AF] transition-all duration-200 focus:outline-none focus:ring-4 ${
            error
              ? 'border-red-400 focus:border-red-500 focus:ring-red-500/10'
              : 'border-[#E2E8F0] hover:border-[#CBD5E1] focus:border-[#4F52E5] focus:ring-[#4F52E5]/12'
          }`}
        />
      </div>
      {error && (
        <p role="alert" className="mt-1 text-[11px] sm:text-xs font-medium text-red-600">
          {error}
        </p>
      )}
    </div>
  );
};

export const AuthScreen: React.FC<AuthScreenProps> = ({ onAuthenticated }) => {
  const isOnline = useOnlineStatus();
  const [mode, setMode] = useState<AuthMode>('login');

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

  const [captchaChallenge, setCaptchaChallenge] = useState(() => generateCaptchaText(5));
  const [captchaInput, setCaptchaInput] = useState('');

  const [pendingUser, setPendingUser] = useState<StudentUser | null>(null);
  const [resendNotice, setResendNotice] = useState<string | null>(null);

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

  const regenerateCaptcha = () => {
    setCaptchaChallenge(generateCaptchaText(5));
    setCaptchaInput('');
    setErrors((prev) => ({ ...prev, captcha: undefined }));
  };

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setErrors({});
    setFormError(null);
    setShowHelpPanel(false);
    setResendNotice(null);
    setCaptchaChallenge(generateCaptchaText(5));
    setCaptchaInput('');
  };

  const handleLoginSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const validation = validateAuthForm(
      'login',
      { username, password, captcha: captchaInput },
      { expectedCaptcha: captchaChallenge }
    );
    setErrors(validation);
    if (Object.keys(validation).length > 0) {
      return;
    }

    const result = loginLocalStudent({ username, password });
    if (result.error) {
      setFormError(result.error);
      regenerateCaptcha();
      return;
    }

    if (result.pendingVerificationUser) {
      setPendingUser(result.pendingVerificationUser);
      setEmail(result.pendingVerificationUser.email);
      setMode('verify-email');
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

  const handleDemoQuickLogin = () => {
    setFormError(null);
    setErrors({});
    setUsername(DEMO_STUDENT_USERNAME);
    setPassword(DEMO_STUDENT_PASS);
    const result = loginLocalStudent({
      username: DEMO_STUDENT_USERNAME,
      password: DEMO_STUDENT_PASS,
    });
    if (result.user) {
      onAuthenticated(result.user);
    }
  };

  const handleRegisterSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const validation = validateAuthForm(
      'signup',
      {
        username,
        phone,
        email,
        password,
        captcha: captchaInput,
      },
      { expectedCaptcha: captchaChallenge }
    );
    setErrors(validation);
    if (Object.keys(validation).length > 0) {
      return;
    }

    const duplicateError = checkRegistrationAvailability({ username, email });
    if (duplicateError) {
      setFormError(duplicateError);
      regenerateCaptcha();
      return;
    }

    const result = signUpLocalStudent({
      username,
      phone,
      email,
      password,
      verified: false,
      skipSessionSave: true,
    });
    if (result.error) {
      setFormError(result.error);
      regenerateCaptcha();
      return;
    }

    if (result.user) {
      setPendingUser(result.user);
      setResendNotice(`Verification link prepared for ${result.user.email}.`);
      setMode('verify-email');
    }
  };

  const handleConfirmEmailVerification = () => {
    setFormError(null);
    const identifier = pendingUser?.uid || pendingUser?.email || email || username;
    const verifiedUser = markLocalStudentVerified(identifier);
    if (!verifiedUser) {
      setFormError('Could not locate your pending registration. Please sign up again.');
      return;
    }
    onAuthenticated(verifiedUser);
  };

  const handleGoogleVerifyEmail = async () => {
    setFormError(null);
    if (!isOnline) {
      setFormError(
        'Google verification requires an internet connection. Click Verify Email Address above while offline.'
      );
      return;
    }

    if (mode === 'register') {
      const baseValidation = validateAuthForm('signup', {
        username,
        phone,
        email,
        password,
      });
      setErrors(baseValidation);
      if (Object.keys(baseValidation).length > 0) {
        return;
      }
    }

    setGoogleLoading(true);
    try {
      const googleUser = await signInWithGoogle();
      const verifiedEmail = googleUser.email || email.trim();

      if (mode === 'verify-email' && pendingUser) {
        const verifiedUser = markLocalStudentVerified(pendingUser.uid, verifiedEmail);
        if (verifiedUser) {
          onAuthenticated({ ...verifiedUser, authProvider: 'google' });
        }
        return;
      }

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
      : mode === 'register'
      ? 'Student Register'
      : 'Verify Email';

  const headingSubtitle =
    mode === 'login'
      ? 'Welcome back! Access your dashboard'
      : mode === 'register'
      ? 'Create & verify your student profile'
      : 'Confirm your email address to enter';

  const targetEmail = pendingUser?.email || email.trim();

  return (
    <div className="bg-login-pastel relative min-h-screen flex flex-col overflow-x-hidden">
      <OfflineBanner />
      <PastelBackdropDoodles />

      {/* Top Left OnTime Mascot Brand Corner */}
      <header className="relative z-20 mx-auto flex h-16 sm:h-20 w-full max-w-6xl items-center justify-between gap-3 px-4 sm:px-8">
        <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
          <div className="flex h-10 w-10 sm:h-12 sm:w-12 items-center justify-center rounded-2xl bg-white shadow-sm ring-1 ring-slate-900/[0.06]">
            <img
              src="/ontime-mascot-logo.svg"
              alt="OnTime logo"
              className="h-8 w-8 sm:h-9 sm:w-9 object-contain"
            />
          </div>
          <span className="font-display text-lg sm:text-[22px] font-extrabold tracking-tight text-[#0F172A]">
            OnTime
          </span>
        </div>

        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          <PWAInstallButton />
        </div>
      </header>

      {/* Main Centered Stage */}
      <main className="relative z-10 mx-auto flex w-full max-w-6xl flex-1 items-center justify-center px-3 sm:px-6 pb-6 sm:pb-10 pt-1 sm:pt-2">
        <div className="relative flex w-full max-w-[1040px] flex-col md:flex-row items-center justify-center">
          {/* Mobile-only peeking character sitting behind the top of the opaque card */}
          <div className="md:hidden relative z-0 -mb-6 flex justify-center pointer-events-none">
            <MobilePeekingStudentCharacter />
          </div>

          {/* Tablet & laptop character leaning flush on the left edge of the card */}
          <div className="hidden md:block relative z-20 -mr-1 shrink-0 pointer-events-none">
            <AnimatedStudentCharacter />
          </div>

          {/* Floating Solid Opaque White Login Card (100% opaque so character behind cannot show through) */}
          <section className="relative z-10 w-full max-w-[400px] sm:max-w-[450px] md:w-[460px] lg:w-[500px] lg:max-w-[500px] rounded-[24px] sm:rounded-[30px] bg-white opacity-100 px-5 py-5 sm:px-10 sm:py-9 shadow-[0_24px_64px_rgba(79,82,229,0.12)] ring-1 ring-slate-900/[0.04]">
              {/* Card Header Badge + Title */}
              <div className="flex items-center gap-2.5 sm:gap-3.5 mb-3.5 sm:mb-6">
                <PortalHeaderBadge isEmailVerify={mode === 'verify-email'} />
                <div className="min-w-0">
                  <h1 className="font-display text-[19px] sm:text-[28px] font-bold tracking-tight text-[#111827] leading-tight">
                    {headingTitle}
                  </h1>
                  <p className="mt-0.5 text-[11px] sm:text-sm text-[#6B7280] leading-snug">
                    {headingSubtitle}
                  </p>
                </div>
              </div>

            {mode === 'login' ? (
              <>
                {formError && (
                  <div
                    role="alert"
                    className="mb-2.5 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[11px] sm:text-xs font-medium text-red-800"
                  >
                    {formError}
                  </div>
                )}

                <form onSubmit={handleLoginSubmit} noValidate className="space-y-2 sm:space-y-3.5">
                  {/* Username or Email */}
                  <div>
                    <label
                      htmlFor="login-username"
                      className="block text-[11px] sm:text-[13px] font-semibold text-[#1F2937]"
                    >
                      Username or Email
                    </label>
                    <div className="relative mt-1">
                      <User
                        className="pointer-events-none absolute left-2.5 sm:left-3.5 top-1/2 h-3.5 w-3.5 sm:h-4 sm:w-4 -translate-y-1/2 text-[#9CA3AF]"
                        aria-hidden="true"
                      />
                      <input
                        id="login-username"
                        type="text"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="alex or alex@campus.edu"
                        autoComplete="username"
                        aria-invalid={Boolean(errors.username)}
                        className={`block h-8 sm:h-10 w-full rounded-lg sm:rounded-xl border bg-white pl-8 sm:pl-10 pr-2.5 sm:pr-3.5 text-xs sm:text-sm text-[#111827] placeholder:text-[#9CA3AF] transition-all duration-200 focus:outline-none focus:ring-4 ${
                          errors.username
                            ? 'border-red-400 focus:border-red-500 focus:ring-red-500/10'
                            : 'border-[#E2E8F0] hover:border-[#CBD5E1] focus:border-[#4F52E5] focus:ring-[#4F52E5]/12'
                        }`}
                      />
                    </div>
                    {errors.username && (
                      <p role="alert" className="mt-1 text-[11px] sm:text-xs font-medium text-red-600">
                        {errors.username}
                      </p>
                    )}
                  </div>

                  {/* Password */}
                  <div>
                    <label
                      htmlFor="login-password"
                      className="block text-[11px] sm:text-[13px] font-semibold text-[#1F2937]"
                    >
                      Password
                    </label>
                    <div className="relative mt-1">
                      <Lock
                        className="pointer-events-none absolute left-2.5 sm:left-3.5 top-1/2 h-3.5 w-3.5 sm:h-4 sm:w-4 -translate-y-1/2 text-[#9CA3AF]"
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
                        className={`block h-8 sm:h-10 w-full rounded-lg sm:rounded-xl border bg-white pl-8 sm:pl-10 pr-9 sm:pr-11 text-xs sm:text-sm text-[#111827] placeholder:text-[#9CA3AF] transition-all duration-200 focus:outline-none focus:ring-4 ${
                          errors.password
                            ? 'border-red-400 focus:border-red-500 focus:ring-red-500/10'
                            : 'border-[#E2E8F0] hover:border-[#CBD5E1] focus:border-[#4F52E5] focus:ring-[#4F52E5]/12'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute inset-y-0 right-0 flex w-9 sm:w-11 items-center justify-center rounded-r-lg sm:rounded-r-xl text-[#6B7280] hover:text-[#4F52E5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F52E5] transition-colors"
                      >
                        {showPassword ? (
                          <Eye className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
                        ) : (
                          <EyeOff className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                    {errors.password && (
                      <p role="alert" className="mt-1 text-[11px] sm:text-xs font-medium text-red-600">
                        {errors.password}
                      </p>
                    )}
                  </div>

                  {/* Visual Security CAPTCHA */}
                  <CaptchaField
                    inputId="login-captcha"
                    challenge={captchaChallenge}
                    value={captchaInput}
                    error={errors.captcha}
                    onChange={(val) => {
                      setCaptchaInput(val);
                      if (errors.captcha) {
                        setErrors((prev) => ({ ...prev, captcha: undefined }));
                      }
                    }}
                    onRefresh={regenerateCaptcha}
                  />

                  {/* Remember me & Forgot password */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] sm:text-[13px]">
                    <label className="inline-flex min-h-[26px] sm:min-h-[32px] items-center gap-1.5 sm:gap-2 cursor-pointer select-none text-[#4B5563] hover:text-[#111827] transition-colors">
                      <input
                        id="remember-me"
                        type="checkbox"
                        checked={rememberMe}
                        onChange={(e) => setRememberMe(e.target.checked)}
                        className="h-3.5 w-3.5 sm:h-4 sm:w-4 rounded border-[#CBD5E1] accent-[#4F52E5] focus:ring-[#4F52E5]"
                      />
                      <span>Remember me</span>
                    </label>

                    <button
                      type="button"
                      onClick={() => setShowHelpPanel((prev) => !prev)}
                      className="min-h-[26px] sm:min-h-[32px] font-semibold text-[#4346D9] hover:text-[#3730A3] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F52E5] rounded px-1 whitespace-nowrap transition-colors"
                    >
                      Forgot password?
                    </button>
                  </div>

                  {showHelpPanel && (
                    <div className="rounded-xl border border-[#DDE0FF] bg-[#F5F6FF] p-2.5 sm:p-3 text-[11px] sm:text-xs text-[#374151] space-y-1">
                      <p className="leading-relaxed">
                        Sign in with your verified student account, try the demo student below, or create a new profile.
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
                    className="mt-0.5 h-9 sm:h-11 w-full rounded-xl bg-[#4F52E5] px-4 text-[13px] sm:text-[15px] font-semibold text-white shadow-[0_10px_24px_rgba(79,82,229,0.28)] hover:bg-[#4346D9] active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F52E5] focus-visible:ring-offset-2 transition-all duration-200"
                  >
                    Sign In
                  </button>
                </form>

                {/* Demo Student Account Strip */}
                <div className="mt-2.5 sm:mt-4 flex items-center justify-between gap-1.5 sm:gap-2 rounded-xl border border-[#E0E4FF] bg-[#F5F6FF] px-2.5 py-1.5 sm:px-3.5 sm:py-2.5">
                  <div className="min-w-0 truncate text-[10px] sm:text-xs text-[#374151]">
                    <span className="font-semibold text-[#312E81]">Demo:</span>{' '}
                    <span className="font-mono text-[#1E1B4B]">
                      {DEMO_STUDENT_USERNAME} / {DEMO_STUDENT_PASS}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleDemoQuickLogin}
                    className="inline-flex items-center gap-1 rounded-lg bg-white px-2 sm:px-2.5 py-1 text-[10px] sm:text-xs font-semibold text-[#4346D9] border border-[#D4D8FF] shadow-2xs hover:bg-[#ECEEFF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F52E5] transition-colors shrink-0 whitespace-nowrap"
                  >
                    <Sparkles className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>Try Demo</span>
                  </button>
                </div>

                {/* Bottom Register Now Link */}
                <p className="mt-2.5 sm:mt-4 text-center text-[11px] sm:text-[13px] text-[#4B5563]">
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
            ) : mode === 'register' ? (
              <>
                {formError && (
                  <div
                    role="alert"
                    className="mb-2.5 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[11px] sm:text-xs font-medium text-red-800"
                  >
                    {formError}
                  </div>
                )}

                <form onSubmit={handleRegisterSubmit} noValidate className="space-y-2 sm:space-y-2.5">
                  <div>
                    <label
                      htmlFor="reg-username"
                      className="block text-[11px] sm:text-[13px] font-semibold text-[#111827]"
                    >
                      Username
                    </label>
                    <div className="relative mt-0.5 sm:mt-1">
                      <User
                        className="pointer-events-none absolute left-2.5 sm:left-3.5 top-1/2 h-3.5 w-3.5 sm:h-4 sm:w-4 -translate-y-1/2 text-[#9CA3AF]"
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
                        className={`block h-8 sm:h-10 w-full rounded-lg sm:rounded-xl border bg-white pl-8 sm:pl-10 pr-2.5 sm:pr-3.5 text-xs sm:text-sm text-[#111827] placeholder:text-[#9CA3AF] transition-all duration-200 focus:outline-none focus:ring-4 ${
                          errors.username
                            ? 'border-red-400 focus:border-red-500 focus:ring-red-500/10'
                            : 'border-[#E2E8F0] hover:border-[#CBD5E1] focus:border-[#4F52E5] focus:ring-[#4F52E5]/12'
                        }`}
                      />
                    </div>
                    {errors.username && (
                      <p role="alert" className="mt-1 text-[11px] sm:text-xs font-medium text-red-600">
                        {errors.username}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="reg-phone"
                      className="block text-[11px] sm:text-[13px] font-semibold text-[#111827]"
                    >
                      Phone number
                    </label>
                    <div className="relative mt-0.5 sm:mt-1">
                      <Phone
                        className="pointer-events-none absolute left-2.5 sm:left-3.5 top-1/2 h-3.5 w-3.5 sm:h-4 sm:w-4 -translate-y-1/2 text-[#9CA3AF]"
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
                        className={`block h-8 sm:h-10 w-full rounded-lg sm:rounded-xl border bg-white pl-8 sm:pl-10 pr-2.5 sm:pr-3.5 text-xs sm:text-sm text-[#111827] placeholder:text-[#9CA3AF] transition-all duration-200 focus:outline-none focus:ring-4 ${
                          errors.phone
                            ? 'border-red-400 focus:border-red-500 focus:ring-red-500/10'
                            : 'border-[#E2E8F0] hover:border-[#CBD5E1] focus:border-[#4F52E5] focus:ring-[#4F52E5]/12'
                        }`}
                      />
                    </div>
                    {errors.phone && (
                      <p role="alert" className="mt-1 text-[11px] sm:text-xs font-medium text-red-600">
                        {errors.phone}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="reg-email"
                      className="block text-[11px] sm:text-[13px] font-semibold text-[#111827]"
                    >
                      Student email
                    </label>
                    <div className="relative mt-0.5 sm:mt-1">
                      <Mail
                        className="pointer-events-none absolute left-2.5 sm:left-3.5 top-1/2 h-3.5 w-3.5 sm:h-4 sm:w-4 -translate-y-1/2 text-[#9CA3AF]"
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
                        className={`block h-8 sm:h-10 w-full rounded-lg sm:rounded-xl border bg-white pl-8 sm:pl-10 pr-2.5 sm:pr-3.5 text-xs sm:text-sm text-[#111827] placeholder:text-[#9CA3AF] transition-all duration-200 focus:outline-none focus:ring-4 ${
                          errors.email
                            ? 'border-red-400 focus:border-red-500 focus:ring-red-500/10'
                            : 'border-[#E2E8F0] hover:border-[#CBD5E1] focus:border-[#4F52E5] focus:ring-[#4F52E5]/12'
                        }`}
                      />
                    </div>
                    {errors.email && (
                      <p role="alert" className="mt-1 text-[11px] sm:text-xs font-medium text-red-600">
                        {errors.email}
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="reg-password"
                      className="block text-[11px] sm:text-[13px] font-semibold text-[#111827]"
                    >
                      Password
                    </label>
                    <div className="relative mt-0.5 sm:mt-1">
                      <Lock
                        className="pointer-events-none absolute left-2.5 sm:left-3.5 top-1/2 h-3.5 w-3.5 sm:h-4 sm:w-4 -translate-y-1/2 text-[#9CA3AF]"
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
                        className={`block h-8 sm:h-10 w-full rounded-lg sm:rounded-xl border bg-white pl-8 sm:pl-10 pr-9 sm:pr-11 text-xs sm:text-sm text-[#111827] placeholder:text-[#9CA3AF] transition-all duration-200 focus:outline-none focus:ring-4 ${
                          errors.password
                            ? 'border-red-400 focus:border-red-500 focus:ring-red-500/10'
                            : 'border-[#E2E8F0] hover:border-[#CBD5E1] focus:border-[#4F52E5] focus:ring-[#4F52E5]/12'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute inset-y-0 right-0 flex w-9 sm:w-11 items-center justify-center rounded-r-lg sm:rounded-r-xl text-[#6B7280] hover:text-[#4F52E5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F52E5] transition-colors"
                      >
                        {showPassword ? (
                          <Eye className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
                        ) : (
                          <EyeOff className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                    {errors.password && (
                      <p role="alert" className="mt-1 text-[11px] sm:text-xs font-medium text-red-600">
                        {errors.password}
                      </p>
                    )}
                  </div>

                  {/* Visual Security CAPTCHA */}
                  <CaptchaField
                    inputId="reg-captcha"
                    challenge={captchaChallenge}
                    value={captchaInput}
                    error={errors.captcha}
                    onChange={(val) => {
                      setCaptchaInput(val);
                      if (errors.captcha) {
                        setErrors((prev) => ({ ...prev, captcha: undefined }));
                      }
                    }}
                    onRefresh={regenerateCaptcha}
                  />

                  <button
                    type="submit"
                    className="mt-0.5 h-9 sm:h-11 w-full rounded-xl bg-[#4F52E5] px-4 text-[13px] sm:text-[15px] font-semibold text-white shadow-[0_10px_24px_rgba(79,82,229,0.28)] hover:bg-[#4346D9] active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4F52E5] focus-visible:ring-offset-2 transition-all duration-200"
                  >
                    Continue to Email Verification
                  </button>
                </form>

                <p className="mt-2.5 sm:mt-4 text-center text-[11px] sm:text-[13px] text-[#4B5563]">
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
              /* Clean Link-Based Email Verification Screen (No OTP Codes) */
              <>
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="inline-flex min-h-[28px] items-center gap-1.5 text-[11px] sm:text-xs font-medium text-[#6B7280] hover:text-[#111827] transition-colors"
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Back to Sign In</span>
                </button>

                {formError && (
                  <div
                    role="alert"
                    className="mt-2.5 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[11px] sm:text-xs font-medium text-red-800"
                  >
                    {formError}
                  </div>
                )}

                <div className="mt-2.5 rounded-xl border border-[#DCE1FF] bg-[#F5F7FF] p-3 sm:p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-semibold text-[#4346D9]">
                      <Mail className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Email Verification</span>
                    </span>
                    <span className="rounded-md bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                      Pending
                    </span>
                  </div>

                  <p className="text-xs sm:text-sm font-semibold text-[#111827] break-all">
                    {targetEmail}
                  </p>

                  <p className="text-[11px] sm:text-xs text-[#4B5563] leading-relaxed">
                    Confirm this email belongs to you to activate your verified student account and open your dashboard.
                  </p>

                  {resendNotice && (
                    <p className="text-[11px] font-medium text-[#4346D9]">
                      {resendNotice}
                    </p>
                  )}
                </div>

                <div className="mt-3 space-y-2">
                  <button
                    type="button"
                    onClick={handleConfirmEmailVerification}
                    className="flex h-9 sm:h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#4F52E5] px-4 text-[13px] sm:text-sm font-semibold text-white shadow-[0_10px_24px_rgba(79,82,229,0.28)] hover:bg-[#4346D9] transition-colors"
                  >
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    <span>Verify Email Address</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      setResendNotice(
                        `Verification link refreshed for ${targetEmail || 'your email'}.`
                      )
                    }
                    className="flex h-8 sm:h-9 w-full items-center justify-center rounded-xl border border-[#E2E8F0] bg-white px-3 text-[11px] sm:text-xs font-semibold text-[#374151] hover:bg-[#F9FAFB] transition-colors"
                  >
                    Resend verification link
                  </button>
                </div>

                {isOnline && (
                  <>
                    <div className="my-2.5 flex items-center gap-2">
                      <div className="h-px flex-1 bg-[#E5E7EB]" />
                      <span className="text-[10px] sm:text-[11px] text-[#6B7280]">
                        or verify with Google
                      </span>
                      <div className="h-px flex-1 bg-[#E5E7EB]" />
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        void handleGoogleVerifyEmail();
                      }}
                      disabled={googleLoading}
                      className="flex h-9 sm:h-10 w-full items-center justify-center gap-2 rounded-xl border border-[#E5E7EB] bg-white px-3 text-[11px] sm:text-xs font-semibold text-[#111827] hover:bg-[#F9FAFB] disabled:opacity-60 transition-colors"
                    >
                      <svg className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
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
                        {googleLoading ? 'Verifying Google account...' : 'Verify directly with Google'}
                      </span>
                    </button>
                  </>
                )}
              </>
            )}
          </section>

          {/* Symmetric spacer on lg+ keeps the login card centered horizontally */}
          <div aria-hidden="true" className="hidden lg:block lg:w-[254px] shrink-0 pointer-events-none" />
        </div>
      </main>
    </div>
  );
};
