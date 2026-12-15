import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BookCheck,
  CalendarDays,
  LayoutDashboard,
  ListTodo,
  LogOut,
  MessageSquare,
  Plus,
  Search,
  Sparkles,
  Timer,
  X,
} from 'lucide-react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  auth,
  buildStudentUser,
  deleteAssignmentFromFirestore,
  ensureUserProfileDoc,
  saveAssignmentToFirestore,
  signOutFirebase,
  subscribeUserAssignments,
  toggleAssignmentInFirestore,
} from './firebase';
import type {
  Assignment,
  AssignmentFilter,
  AssignmentFormInput,
  StudentUser,
  StudyPlanResponse,
} from './types';
import {
  filterAssignments,
  getDeadlineStatus,
  isDueWithin24Hours,
  sortAssignmentsByDueDate,
} from './utils/assignments';
import {
  createSampleAssignments,
  getNotifiedMap,
  loadLocalAssignments,
  loadPomodoroStats,
  markAssignmentNotified,
  saveLocalAssignments,
} from './utils/storage';
import { parseEmailActionParams } from './utils/auth';
import { AuthScreen } from './components/AuthScreen';
import { EmailVerificationPage } from './components/EmailVerificationPage';
import { AssignmentCard } from './components/AssignmentCard';
import { AssignmentFormModal } from './components/AssignmentFormModal';
import { OverviewPerformanceSection } from './components/OverviewPerformanceSection';
import { ScheduleNoticeRail } from './components/ScheduleNoticeRail';
import { StudyPlanView } from './components/StudyPlanView';
import { StudyCoachChat } from './components/StudyCoachChat';
import { PomodoroTimer } from './components/PomodoroTimer';
import { OfflineBanner, PWAInstallButton } from './components/PWAInstallButton';

type ActiveTab = 'assignments' | 'plan' | 'focus' | 'coach';

const FILTER_OPTIONS: { value: AssignmentFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'pending', label: 'Pending' },
  { value: 'completed', label: 'Completed' },
];

const SIDEBAR_NAV: {
  id: ActiveTab;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'assignments', label: 'Dashboard', Icon: LayoutDashboard },
  { id: 'plan', label: 'Study Plan', Icon: CalendarDays },
  { id: 'focus', label: 'Focus Timer', Icon: Timer },
  { id: 'coach', label: 'Study Coach', Icon: MessageSquare },
];

export default function App() {
  const [user, setUser] = useState<StudentUser | null>(null);
  const [firebaseAuthReady, setFirebaseAuthReady] = useState(false);
  const [firebaseUid, setFirebaseUid] = useState<string | null>(null);
  const [unverifiedEmail, setUnverifiedEmail] = useState<string | null>(null);
  const [prefillAuthEmail, setPrefillAuthEmail] = useState<string | null>(null);
  const [emailActionParams, setEmailActionParams] = useState(() =>
    typeof window !== 'undefined'
      ? parseEmailActionParams(window.location.pathname, window.location.search)
      : { isVerifyRoute: false, mode: null, oobCode: null, continueUrl: null }
  );

  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [filter, setFilter] = useState<AssignmentFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<ActiveTab>('assignments');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingAssignment, setEditingAssignment] = useState<Assignment | null>(null);
  const [studyPlan, setStudyPlan] = useState<StudyPlanResponse | null>(null);
  const [focusTrigger, setFocusTrigger] = useState<{
    assignmentId: string;
    nonce: number;
  } | null>(null);
  const pomodoroRef = useRef<HTMLDivElement | null>(null);
  const assignmentsListRef = useRef<HTMLDivElement | null>(null);
  const [now, setNow] = useState<Date>(() => new Date());
  const [syncError, setSyncError] = useState<string | null>(null);
  const [notificationPermission, setNotificationPermission] = useState<
    NotificationPermission | 'unsupported'
  >(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported'
  );

  // Clean up any legacy local auth/session storage keys while preserving assignment caches
  useEffect(() => {
    try {
      localStorage.removeItem('sat_users_v1');
      localStorage.removeItem('sat_session_v1');
    } catch {
      // Ignore storage restrictions
    }
  }, []);

  // Firebase Auth is the single source of truth for session state, refresh, login, logout, and verification
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (fbUser) => {
      if (!fbUser) {
        setFirebaseUid(null);
        setUser(null);
        setUnverifiedEmail(null);
        setAssignments([]);
        setStudyPlan(null);
        setSyncError(null);
        setFirebaseAuthReady(true);
        return;
      }

      setFirebaseUid(fbUser.uid);

      if (!fbUser.emailVerified) {
        setUser(null);
        setUnverifiedEmail(fbUser.email || null);
        setAssignments([]);
        setStudyPlan(null);
        setFirebaseAuthReady(true);
        return;
      }

      const verifiedUser = buildStudentUser(fbUser);
      setUnverifiedEmail(null);
      setUser(verifiedUser);
      setFirebaseAuthReady(true);
      void ensureUserProfileDoc(verifiedUser).catch(() => {
        // Offline or transient sync failure is tolerated locally
      });
    });

    return unsubscribe;
  }, []);

  // Load local cached assignments immediately whenever an authenticated verified user signs in
  useEffect(() => {
    if (!user || !user.emailVerified) {
      setAssignments([]);
      setStudyPlan(null);
      return;
    }
    setAssignments(loadLocalAssignments(user.uid));
  }, [user]);

  // Attach Firestore live listener for all verified Firebase users
  useEffect(() => {
    if (
      !user ||
      !user.emailVerified ||
      !firebaseAuthReady ||
      firebaseUid !== user.uid
    ) {
      return;
    }

    const unsubscribe = subscribeUserAssignments(
      user.uid,
      (remoteItems) => {
        setSyncError(null);
        setAssignments(remoteItems);
        saveLocalAssignments(user.uid, remoteItems);
      },
      (err) => {
        setSyncError(err.message);
      }
    );

    return unsubscribe;
  }, [user, firebaseAuthReady, firebaseUid]);

  // Request Notification permission when logged-in student opens dashboard
  useEffect(() => {
    if (!user || typeof window === 'undefined' || !('Notification' in window)) {
      return;
    }
    setNotificationPermission(Notification.permission);
    if (Notification.permission === 'default') {
      try {
        void Notification.requestPermission()
          .then((perm) => setNotificationPermission(perm))
          .catch(() => {
            // Browser requires explicit click; keep button available
          });
      } catch {
        // Ignore synchronous errors in restricted environments
      }
    }
  }, [user]);

  // Tick every 60 seconds and trigger notifications for pending assignments due within 24h
  useEffect(() => {
    if (!user) return;

    const checkReminders = () => {
      const currentNow = new Date();
      setNow(currentNow);

      if (
        typeof window === 'undefined' ||
        !('Notification' in window) ||
        Notification.permission !== 'granted'
      ) {
        return;
      }

      const notified = getNotifiedMap(user.uid);
      for (const item of assignments) {
        if (isDueWithin24Hours(item, currentNow) && !notified[item.id]) {
          try {
            new Notification('Assignment due within 24 hours', {
              body: `${item.subject}: ${item.title}`,
              tag: `due-24h-${item.id}`,
            });
            markAssignmentNotified(user.uid, item.id);
          } catch {
            // Ignore notification construction failure in restricted webviews
          }
        }
      }
    };

    checkReminders();
    const intervalId = window.setInterval(checkReminders, 60_000);
    return () => window.clearInterval(intervalId);
  }, [user, assignments]);

  const sortedAssignments = useMemo(
    () => sortAssignmentsByDueDate(assignments),
    [assignments]
  );

  const filteredAssignments = useMemo(() => {
    const byTab = filterAssignments(sortedAssignments, filter);
    const q = searchQuery.trim().toLowerCase();
    if (!q) return byTab;
    return byTab.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.subject.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q)
    );
  }, [sortedAssignments, filter, searchQuery]);

  const pendingAssignments = useMemo(
    () => sortedAssignments.filter((a) => !a.completed),
    [sortedAssignments]
  );

  const dueWithin24h = useMemo(
    () => pendingAssignments.filter((a) => isDueWithin24Hours(a, now)),
    [pendingAssignments, now]
  );

  const stats = useMemo(() => {
    let overdue = 0;
    let dueSoon = 0;
    let safe = 0;
    let completed = 0;

    for (const item of assignments) {
      const status = getDeadlineStatus(item, now);
      if (status === 'overdue') overdue += 1;
      else if (status === 'due_soon') dueSoon += 1;
      else if (status === 'safe') safe += 1;
      else completed += 1;
    }

    return { overdue, dueSoon, safe, completed };
  }, [assignments, now]);

  const pomodoroStats = useMemo(
    () => (user ? loadPomodoroStats(user.uid) : { totalFocusMinutes: 0 }),
    [user, focusTrigger]
  );

  const handleAuthenticated = (authedUser: StudentUser) => {
    if (!authedUser.emailVerified) {
      setUnverifiedEmail(authedUser.email || null);
      return;
    }
    setUnverifiedEmail(null);
    setFirebaseUid(authedUser.uid);
    setUser(authedUser);
    setAssignments(loadLocalAssignments(authedUser.uid));
    setActiveTab('assignments');
  };

  const handleLogout = async () => {
    try {
      await signOutFirebase();
    } catch {
      // Ignore offline signOut errors
    }
    setUser(null);
    setUnverifiedEmail(null);
    setFirebaseUid(null);
    setAssignments([]);
    setStudyPlan(null);
    setSyncError(null);
  };

  const handleSaveAssignment = (
    input: AssignmentFormInput,
    existingId?: string
  ) => {
    if (!user) return;

    const timestamp = new Date().toISOString();
    let targetItem: Assignment;
    let nextList: Assignment[];
    const isNew = !existingId;

    if (existingId) {
      const existing = assignments.find((a) => a.id === existingId);
      targetItem = {
        id: existingId,
        userId: user.uid,
        subject: input.subject,
        title: input.title,
        description: input.description,
        dueDate: input.dueDate,
        priority: input.priority,
        completed: existing?.completed ?? false,
        createdAt: existing?.createdAt ?? timestamp,
        updatedAt: timestamp,
      };
      nextList = assignments.map((a) => (a.id === existingId ? targetItem : a));
    } else {
      targetItem = {
        id: `asg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        userId: user.uid,
        subject: input.subject,
        title: input.title,
        description: input.description,
        dueDate: input.dueDate,
        priority: input.priority,
        completed: false,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      nextList = [...assignments, targetItem];
    }

    setAssignments(nextList);
    saveLocalAssignments(user.uid, nextList);

    if (user.emailVerified && navigator.onLine) {
      void saveAssignmentToFirestore(targetItem, isNew).catch((err) => {
        setSyncError(err instanceof Error ? err.message : 'Failed to sync to cloud.');
      });
    }
  };

  const handleToggleDone = (assignment: Assignment) => {
    if (!user) return;
    const nextCompleted = !assignment.completed;
    const timestamp = new Date().toISOString();
    const nextList = assignments.map((a) =>
      a.id === assignment.id
        ? { ...a, completed: nextCompleted, updatedAt: timestamp }
        : a
    );
    setAssignments(nextList);
    saveLocalAssignments(user.uid, nextList);

    if (user.emailVerified && navigator.onLine) {
      void toggleAssignmentInFirestore(user.uid, assignment.id, nextCompleted).catch(
        (err) => {
          setSyncError(err instanceof Error ? err.message : 'Failed to sync status.');
        }
      );
    }
  };

  const handleDeleteAssignment = (assignment: Assignment) => {
    if (!user) return;
    const nextList = assignments.filter((a) => a.id !== assignment.id);
    setAssignments(nextList);
    saveLocalAssignments(user.uid, nextList);

    if (user.emailVerified && navigator.onLine) {
      void deleteAssignmentFromFirestore(user.uid, assignment.id).catch((err) => {
        setSyncError(err instanceof Error ? err.message : 'Failed to delete from cloud.');
      });
    }
  };

  const handleLoadSamples = () => {
    if (!user) return;
    const samples = createSampleAssignments(user.uid);
    const nextList = [...assignments, ...samples];
    setAssignments(nextList);
    saveLocalAssignments(user.uid, nextList);

    if (user.emailVerified && navigator.onLine) {
      for (const sample of samples) {
        void saveAssignmentToFirestore(sample, true).catch(() => {
          // Ignore transient cloud sync issues on demo seed
        });
      }
    }
  };

  const handleRequestNotifications = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    try {
      const perm = await Notification.requestPermission();
      setNotificationPermission(perm);
    } catch {
      // Ignore browser block
    }
  };

  const handleFocusAssignment = (item: Assignment) => {
    setFocusTrigger({ assignmentId: item.id, nonce: Date.now() });
    if (typeof window !== 'undefined' && window.innerWidth < 1280) {
      pomodoroRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
    }
  };

  const clearEmailActionRoute = () => {
    if (typeof window !== 'undefined') {
      window.history.replaceState({}, '', '/');
    }
    setEmailActionParams({
      isVerifyRoute: false,
      mode: null,
      oobCode: null,
      continueUrl: null,
    });
  };

  if (!firebaseAuthReady) {
    return (
      <div className="bg-login-pastel min-h-screen flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3 rounded-2xl bg-white/95 px-8 py-6 shadow-[0_20px_50px_rgba(79,82,229,0.12)]">
          <img
            src="/ontime-mascot-logo.svg"
            alt="OnTime logo"
            className="h-12 w-12 object-contain animate-pulse"
          />
          <p className="font-display text-sm font-semibold text-[#111827]">
            Restoring your OnTime session...
          </p>
        </div>
      </div>
    );
  }

  if (emailActionParams.isVerifyRoute) {
    return (
      <EmailVerificationPage
        oobCode={emailActionParams.oobCode}
        onContinue={(verifiedStudent, prefillEmail) => {
          clearEmailActionRoute();
          if (verifiedStudent && verifiedStudent.emailVerified) {
            handleAuthenticated(verifiedStudent);
            return;
          }
          if (auth.currentUser && auth.currentUser.emailVerified) {
            handleAuthenticated(buildStudentUser(auth.currentUser));
            return;
          }
          setPrefillAuthEmail(prefillEmail ?? null);
        }}
        onBackToSignIn={(prefillEmail) => {
          clearEmailActionRoute();
          setPrefillAuthEmail(prefillEmail ?? null);
        }}
      />
    );
  }

  if (!user || !user.emailVerified) {
    return (
      <AuthScreen
        unverifiedEmail={unverifiedEmail}
        initialEmail={prefillAuthEmail}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#F8F9FB] text-[#111827] flex flex-col md:flex-row">
      {/* Dark Charcoal Sidebar matching image_362d4715.png */}
      <aside
        aria-label="Sidebar navigation"
        className="hidden md:flex md:w-[232px] lg:w-[244px] md:shrink-0 md:flex-col md:sticky md:top-0 md:h-screen bg-[#222325] text-white"
      >
        {/* Top Mascot Logo + Brand Lockup */}
        <div className="px-6 pt-6 pb-5 border-b border-white/[0.07]">
          <button
            type="button"
            onClick={() => setActiveTab('assignments')}
            aria-label="OnTime"
            className="flex items-center gap-3 text-left shrink-0"
          >
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#EEF3F8] p-1 shrink-0">
              <img
                src="/ontime-mascot-logo.svg"
                alt="OnTime logo"
                className="h-9 w-9 object-contain"
              />
            </div>
            <div className="min-w-0">
              <p className="font-display text-base font-bold tracking-tight text-white">
                OnTime
              </p>
              <p className="truncate text-xs font-medium text-[#E5E7EB]">
                {user.name}
              </p>
              {user.email && (
                <p className="truncate text-[10px] text-[#9CA3AF]">
                  {user.email}
                </p>
              )}
            </div>
          </button>
        </div>

        {/* Navigation Items matching reference spacing & active/inactive contrast */}
        <nav aria-label="Primary" className="flex-1 space-y-1.5 px-4 py-6">
          {SIDEBAR_NAV.map(({ id, label, Icon }) => {
            const isActive = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                aria-current={isActive ? 'page' : undefined}
                className={`flex min-h-[42px] w-full items-center gap-3 rounded-xl px-3 py-2 text-sm transition-colors whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'font-semibold text-white bg-white/[0.06]'
                    : 'font-normal text-[#9CA3AF] hover:text-white hover:bg-white/[0.04]'
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    isActive ? 'text-white' : 'text-[#9CA3AF]'
                  }`}
                  aria-hidden="true"
                />
                <span>{label}</span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => {
              setActiveTab('assignments');
              assignmentsListRef.current?.scrollIntoView({
                behavior: 'smooth',
                block: 'nearest',
              });
            }}
            className="flex min-h-[42px] w-full items-center gap-3 rounded-xl px-3 py-2 text-sm font-normal text-[#9CA3AF] hover:text-white hover:bg-white/[0.04] transition-colors whitespace-nowrap shrink-0"
          >
            <ListTodo className="h-4 w-4 shrink-0 text-[#9CA3AF]" aria-hidden="true" />
            <span>Assignments</span>
          </button>

          {notificationPermission === 'default' && (
            <button
              type="button"
              onClick={() => {
                void handleRequestNotifications();
              }}
              className="flex min-h-[42px] w-full items-center gap-3 rounded-xl px-3 py-2 text-sm font-normal text-[#9CA3AF] hover:text-white hover:bg-white/[0.04] transition-colors whitespace-nowrap shrink-0"
            >
              <Bell className="h-4 w-4 shrink-0 text-[#9CA3AF]" aria-hidden="true" />
              <span>Notifications</span>
            </button>
          )}
        </nav>

        {/* Bottom PWA & Logout matching reference */}
        <div className="px-4 pb-6 pt-3 border-t border-white/[0.07] space-y-2.5">
          <PWAInstallButton />

          <button
            type="button"
            onClick={() => {
              void handleLogout();
            }}
            className="flex min-h-[42px] w-full items-center gap-3 rounded-xl px-3 py-2 text-sm font-normal text-[#9CA3AF] hover:text-white hover:bg-white/[0.04] transition-colors whitespace-nowrap"
          >
            <LogOut className="h-4 w-4 shrink-0 text-[#9CA3AF]" aria-hidden="true" />
            <span>Logout</span>
          </button>
        </div>
      </aside>

      {/* Main Content Workspace */}
      <div className="flex-1 min-w-0 flex flex-col pb-24 md:pb-10">
        <OfflineBanner />

        {/* Mobile Sticky Top Header */}
        <header className="md:hidden sticky top-0 z-30 border-b border-slate-200/80 bg-white/95 backdrop-blur-md">
          <div className="flex h-14 items-center justify-between gap-3 px-4">
            <button
              type="button"
              onClick={() => setActiveTab('assignments')}
              aria-label="OnTime"
              className="flex items-center gap-2 shrink-0"
            >
              <img
                src="/ontime-mascot-logo.svg"
                alt="OnTime logo"
                className="h-9 w-9 object-contain"
              />
              <span className="font-display text-base font-bold text-[#111827]">
                OnTime
              </span>
            </button>

            <div className="flex items-center gap-2 shrink-0">
              <PWAInstallButton />
              <button
                type="button"
                onClick={() => {
                  void handleLogout();
                }}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-[#374151] hover:bg-slate-50 transition-colors whitespace-nowrap"
              >
                <LogOut className="h-3.5 w-3.5 text-[#6B7280]" aria-hidden="true" />
                <span>Logout</span>
              </button>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1220px] px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
          {/* Top Search & Primary Actions Row matching reference top bar */}
          <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full sm:max-w-md">
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6B7280]"
                aria-hidden="true"
              />
              <label htmlFor="assignment-search" className="sr-only">
                Search assignments
              </label>
              <input
                id="assignment-search"
                type="search"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  if (activeTab !== 'assignments') {
                    setActiveTab('assignments');
                  }
                }}
                placeholder="Search assignments or subjects..."
                className="h-11 w-full rounded-xl bg-white pl-10 pr-9 text-sm text-[#111827] placeholder:text-[#9CA3AF] shadow-[0_2px_10px_rgba(15,23,42,0.03)] border border-slate-100 focus:border-[#2456F5] focus:outline-none focus:ring-2 focus:ring-[#2456F5]/15"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-[#9CA3AF] hover:text-[#374151]"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              {activeTab !== 'plan' && (
                <button
                  type="button"
                  onClick={() => setActiveTab('plan')}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs sm:text-sm font-semibold text-[#111827] hover:bg-slate-50 transition-colors shadow-[0_2px_10px_rgba(15,23,42,0.03)] whitespace-nowrap shrink-0"
                >
                  <Sparkles className="h-4 w-4 text-[#2456F5]" aria-hidden="true" />
                  <span>Plan my week</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setEditingAssignment(null);
                  setIsModalOpen(true);
                }}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#2456F5] px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-[#1D4ED8] transition-colors shadow-sm whitespace-nowrap shrink-0"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Add assignment</span>
              </button>
            </div>
          </header>

          {syncError && (
            <div
              role="alert"
              className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900"
            >
              Cloud sync notice: working from local device copy. ({syncError})
            </div>
          )}

          {/* DASHBOARD VIEW */}
          {activeTab === 'assignments' && (
            <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-12 xl:items-start">
              {/* Left Main Grid (Overview + Study Progress Bar Chart + Assignments) */}
              <div className="space-y-6 xl:col-span-8">
                <OverviewPerformanceSection
                  assignments={assignments}
                  stats={stats}
                  focusMinutesLogged={pomodoroStats.totalFocusMinutes}
                  onSelectFilter={(nextFilter) => {
                    setFilter(nextFilter);
                    assignmentsListRef.current?.scrollIntoView({
                      behavior: 'smooth',
                      block: 'nearest',
                    });
                  }}
                  onSeeAllAssignments={() => {
                    setFilter('all');
                    assignmentsListRef.current?.scrollIntoView({
                      behavior: 'smooth',
                      block: 'nearest',
                    });
                  }}
                  onOpenPlan={() => setActiveTab('plan')}
                />

                {/* Your Assignments List (replaces bottom Recent Classes cards with interactive Assignment cards) */}
                <section ref={assignmentsListRef} className="space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="font-display text-base font-bold text-[#111827]">
                        Your assignments
                      </h2>
                      <p className="text-xs text-[#6B7280]">
                        {searchQuery
                          ? `Filtered by "${searchQuery}"`
                          : 'Sorted by earliest due date'}
                      </p>
                    </div>

                    <div
                      role="tablist"
                      aria-label="Filter assignments"
                      className="inline-flex rounded-xl bg-white p-1 shadow-[0_2px_10px_rgba(15,23,42,0.03)] border border-slate-100"
                    >
                      {FILTER_OPTIONS.map((opt) => {
                        const active = filter === opt.value;
                        const count =
                          opt.value === 'all'
                            ? assignments.length
                            : opt.value === 'pending'
                            ? pendingAssignments.length
                            : stats.completed;

                        return (
                          <button
                            key={opt.value}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            onClick={() => setFilter(opt.value)}
                            className={`min-h-[36px] rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                              active
                                ? 'bg-[#2456F5] text-white'
                                : 'text-[#6B7280] hover:text-[#111827]'
                            }`}
                          >
                            {opt.label} ({count})
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {filteredAssignments.length > 0 ? (
                    <div className="space-y-3" data-testid="assignment-list">
                      {filteredAssignments.map((assignment) => (
                        <AssignmentCard
                          key={assignment.id}
                          assignment={assignment}
                          now={now}
                          onToggleDone={handleToggleDone}
                          onEdit={(item) => {
                            setEditingAssignment(item);
                            setIsModalOpen(true);
                          }}
                          onDelete={handleDeleteAssignment}
                          onFocus={handleFocusAssignment}
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center shadow-[0_4px_20px_rgba(15,23,42,0.03)]">
                      <BookCheck
                        className="mx-auto h-9 w-9 text-[#2456F5]"
                        aria-hidden="true"
                      />
                      <h3 className="mt-3 font-display text-base font-semibold text-[#111827]">
                        {assignments.length === 0
                          ? 'No assignments yet'
                          : searchQuery
                          ? 'No matching assignments'
                          : `No ${filter} assignments`}
                      </h3>
                      <p className="mt-1 text-sm text-[#6B7280]">
                        {assignments.length === 0
                          ? 'Add your first assignment to start tracking deadlines and generating study plans.'
                          : searchQuery
                          ? 'Try clearing your search query or switching filter tabs.'
                          : 'Switch filter tabs or add a new assignment.'}
                      </p>
                      <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingAssignment(null);
                            setIsModalOpen(true);
                          }}
                          className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#2456F5] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1D4ED8] transition-colors"
                        >
                          <Plus className="h-4 w-4" aria-hidden="true" />
                          <span>Add assignment</span>
                        </button>

                        {assignments.length === 0 && (
                          <button
                            type="button"
                            onClick={handleLoadSamples}
                            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-[#374151] hover:bg-slate-50 transition-colors"
                          >
                            Load sample assignments
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </section>
              </div>

              {/* Right Column: Task Schedule + Notice Board + Pomodoro Timer */}
              <div className="xl:col-span-4 space-y-6">
                <ScheduleNoticeRail
                  assignments={assignments}
                  dueWithin24h={dueWithin24h}
                  now={now}
                  notificationPermission={notificationPermission}
                  onRequestNotifications={() => {
                    void handleRequestNotifications();
                  }}
                  onEditAssignment={(item) => {
                    setEditingAssignment(item);
                    setIsModalOpen(true);
                  }}
                  onFocusAssignment={handleFocusAssignment}
                  onOpenPlan={() => setActiveTab('plan')}
                  onAddAssignment={() => {
                    setEditingAssignment(null);
                    setIsModalOpen(true);
                  }}
                />

                <div ref={pomodoroRef} className="scroll-mt-20">
                  <PomodoroTimer
                    userId={user.uid}
                    pendingAssignments={pendingAssignments}
                    focusTrigger={focusTrigger}
                  />
                </div>
              </div>
            </div>
          )}

          {/* DEDICATED STUDY PLAN VIEW */}
          {activeTab === 'plan' && (
            <div className="mt-6">
              <StudyPlanView
                studentName={user.name}
                pendingAssignments={pendingAssignments}
                plan={studyPlan}
                onPlanGenerated={setStudyPlan}
              />
            </div>
          )}

          {/* DEDICATED FOCUS TIMER VIEW */}
          {activeTab === 'focus' && (
            <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
              <div className="lg:col-span-6">
                <PomodoroTimer
                  userId={user.uid}
                  pendingAssignments={pendingAssignments}
                  focusTrigger={focusTrigger}
                />
              </div>

              <section
                aria-label="Pending focus queue"
                className="lg:col-span-6 rounded-2xl border border-slate-100 bg-white p-5 sm:p-6 shadow-[0_4px_20px_rgba(15,23,42,0.04)]"
              >
                <h2 className="font-display text-base font-bold text-[#111827]">
                  Focus queue
                </h2>
                <p className="mt-1 text-xs text-[#6B7280]">
                  Choose any pending assignment to start a 25-minute sprint.
                </p>

                {pendingAssignments.length > 0 ? (
                  <div className="mt-4 space-y-2.5">
                    {pendingAssignments.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 bg-[#F8F9FB] px-4 py-3"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-display text-sm font-semibold text-[#111827]">
                            {item.title}
                          </p>
                          <p className="truncate text-xs text-[#6B7280]">
                            {item.subject}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setFocusTrigger({
                              assignmentId: item.id,
                              nonce: Date.now(),
                            })
                          }
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#2456F5] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1D4ED8] transition-colors whitespace-nowrap shrink-0"
                        >
                          <Timer className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Focus</span>
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-4 text-sm text-[#6B7280]">
                    All assignments are completed. Start a general study session anytime.
                  </p>
                )}
              </section>
            </div>
          )}

          {/* DEDICATED STUDY COACH VIEW */}
          {activeTab === 'coach' && (
            <div className="mt-6 max-w-3xl">
              <StudyCoachChat
                userId={user.uid}
                studentName={user.name}
                pendingAssignments={pendingAssignments}
              />
            </div>
          )}
        </main>
      </div>

      {/* Mobile Bottom Tab Bar */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-slate-200 bg-white/95 backdrop-blur-md pb-safe"
      >
        <div className="grid h-16 grid-cols-5 items-center px-1">
          <button
            type="button"
            onClick={() => setActiveTab('assignments')}
            className={`flex h-full flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors ${
              activeTab === 'assignments' ? 'text-[#2456F5]' : 'text-[#6B7280]'
            }`}
          >
            <LayoutDashboard className="h-5 w-5" aria-hidden="true" />
            <span>Tasks</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('plan')}
            className={`flex h-full flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors ${
              activeTab === 'plan' ? 'text-[#2456F5]' : 'text-[#6B7280]'
            }`}
          >
            <CalendarDays className="h-5 w-5" aria-hidden="true" />
            <span>Plan</span>
          </button>

          <div className="flex items-center justify-center">
            <button
              type="button"
              onClick={() => {
                setEditingAssignment(null);
                setIsModalOpen(true);
              }}
              aria-label="Add assignment"
              className="-mt-4 flex h-12 w-12 items-center justify-center rounded-full bg-[#2456F5] text-white shadow-lg shadow-[#2456F5]/30 ring-4 ring-white hover:bg-[#1D4ED8] transition-colors"
            >
              <Plus className="h-6 w-6" aria-hidden="true" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setActiveTab('focus')}
            className={`flex h-full flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors ${
              activeTab === 'focus' ? 'text-[#2456F5]' : 'text-[#6B7280]'
            }`}
          >
            <Timer className="h-5 w-5" aria-hidden="true" />
            <span>Focus</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('coach')}
            className={`flex h-full flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors ${
              activeTab === 'coach' ? 'text-[#2456F5]' : 'text-[#6B7280]'
            }`}
          >
            <MessageSquare className="h-5 w-5" aria-hidden="true" />
            <span>Coach</span>
          </button>
        </div>
      </nav>

      {/* Add / Edit Modal */}
      <AssignmentFormModal
        isOpen={isModalOpen}
        editingAssignment={editingAssignment}
        onClose={() => {
          setIsModalOpen(false);
          setEditingAssignment(null);
        }}
        onSave={handleSaveAssignment}
      />
    </div>
  );
}
