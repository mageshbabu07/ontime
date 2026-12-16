import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
} from 'react';
import {
  deleteAssignmentFromFirestore,
  deleteTodoFromFirestore,
  isStudyPlanConflictError,
  saveAssignmentToFirestore,
  savePomodoroStatsToFirestore,
  saveStudyPlanToFirestore,
  saveTodoToFirestore,
  subscribePomodoroStats,
  subscribeStudyPlan,
  subscribeUserAssignments,
  subscribeUserTodos,
  toggleAssignmentInFirestore,
  toggleTodoInFirestore,
} from '../firebase';
import type {
  ActiveTab,
  Assignment,
  AssignmentFilter,
  AssignmentFormInput,
  PendingSyncOperation,
  StudentUser,
  StudyPlanResponse,
  SyncStatusState,
  TodoItem,
} from '../types';
import {
  filterAssignments,
  getDeadlineStatus,
  isDueWithin24Hours,
  sortAssignmentsByDueDate,
} from '../utils/assignments';
import {
  POMODORO_PHASE_LABELS,
  formatTimerSeconds,
  type PomodoroPhase,
} from '../utils/pomodoro';
import {
  appendStudyPlanConflictBackup,
  createSampleAssignments,
  getNotifiedMap,
  loadLocalAssignments,
  loadLocalStudyPlan,
  loadLocalTodos,
  loadPomodoroStats,
  loadStudyPlanMeta,
  loadSyncQueue,
  markAssignmentNotified,
  saveLocalAssignments,
  saveLocalStudyPlan,
  saveLocalTodos,
  savePomodoroStats,
  saveStudyPlanMeta,
  saveSyncQueue,
} from '../utils/storage';
import {
  POMODORO_OP_KEY,
  enqueueSyncOperation,
  getSyncStatusSummary,
  isConflictOperation,
  isRetryableNetworkError,
  resolveStudyPlanConflictInQueue,
} from '../utils/syncQueue';
import { createTodoItem, getTodoMetrics, sortTodos } from '../utils/todos';
import {
  createInitialPlannerState,
  plannerReducer,
  type PomodoroState,
} from './plannerReducer';

const BASE_TITLE = 'OnTime';

function playCompletionChime(): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    [523.25, 659.25].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.16);
      gain.gain.setValueAtTime(0.08, now + idx * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.16 + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.16);
      osc.stop(now + idx * 0.16 + 0.36);
    });

    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 800);
  } catch {
    // Audio playback may be blocked in restricted contexts
  }
}

export interface AssignmentStats {
  overdue: number;
  dueSoon: number;
  safe: number;
  completed: number;
}

export interface PlannerContextValue {
  user: StudentUser | null;
  assignments: Assignment[];
  sortedAssignments: Assignment[];
  filteredAssignments: Assignment[];
  pendingAssignments: Assignment[];
  dueWithin24h: Assignment[];
  stats: AssignmentStats;

  todos: TodoItem[];
  sortedTodos: TodoItem[];
  todoMetrics: { total: number; completed: number; pending: number };

  studyPlan: StudyPlanResponse | null;
  pomodoro: PomodoroState;

  filter: AssignmentFilter;
  searchQuery: string;
  activeTab: ActiveTab;
  isAssignmentModalOpen: boolean;
  editingAssignment: Assignment | null;
  now: Date;
  notificationPermission: NotificationPermission | 'unsupported';
  syncStatus: SyncStatusState;
  subscriptionError: string | null;

  setActiveTab: (tab: ActiveTab) => void;
  setFilter: (filter: AssignmentFilter) => void;
  setSearchQuery: (query: string) => void;
  openAssignmentModal: (editing?: Assignment | null) => void;
  closeAssignmentModal: () => void;

  saveAssignment: (input: AssignmentFormInput, existingId?: string) => void;
  toggleAssignmentDone: (assignment: Assignment) => void;
  deleteAssignment: (assignment: Assignment) => void;
  loadSampleAssignments: () => void;

  addTodo: (text: string) => void;
  toggleTodo: (todo: TodoItem) => void;
  deleteTodo: (todoId: string) => void;
  clearCompletedTodos: () => void;

  saveStudyPlan: (plan: StudyPlanResponse) => void;
  resolveStudyPlanConflict: (
    resolution: 'keep_local' | 'keep_latest_local' | 'keep_server'
  ) => void;

  togglePomodoroRunning: () => void;
  selectPomodoroPhase: (phase: PomodoroPhase) => void;
  resetPomodoro: () => void;
  skipPomodoroPhase: () => void;
  selectPomodoroAssignment: (assignmentId: string) => void;
  focusAssignment: (assignment: Assignment) => void;

  requestNotifications: () => Promise<void>;
  retrySync: () => void;
}

const PlannerContext = createContext<PlannerContextValue | null>(null);

interface PlannerProviderProps {
  user: StudentUser | null;
  firebaseAuthReady: boolean;
  firebaseUid: string | null;
  children: React.ReactNode;
}

export const PlannerProvider: React.FC<PlannerProviderProps> = ({
  user,
  firebaseAuthReady,
  firebaseUid,
  children,
}) => {
  const initialPerm: NotificationPermission | 'unsupported' =
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported';

  const [state, dispatch] = useReducer(
    plannerReducer,
    initialPerm,
    createInitialPlannerState
  );

  // Track the UID that currently owns hydrated state so logout/switch never writes stale data
  const hydratedUidRef = useRef<string | null>(null);
  const syncingRef = useRef(false);

  // Hydrate per-user local caches immediately on verified user login, reset on logout
  useEffect(() => {
    if (!user || !user.emailVerified) {
      hydratedUidRef.current = null;
      dispatch({ type: 'RESET_STATE' });
      return;
    }

    const cachedAssignments = loadLocalAssignments(user.uid);
    const cachedTodos = loadLocalTodos(user.uid);
    const cachedPlan = loadLocalStudyPlan(user.uid);
    const cachedPlanMeta = loadStudyPlanMeta(user.uid);
    const cachedPomodoro = loadPomodoroStats(user.uid);
    let cachedQueue = loadSyncQueue(user.uid);

    // Preserve any pre-existing local Pomodoro sessions for Firestore sync
    if (
      (cachedPomodoro.completedSessions > 0 || cachedPomodoro.totalFocusMinutes > 0) &&
      !cachedQueue.some((op) => op.key === POMODORO_OP_KEY)
    ) {
      cachedQueue = enqueueSyncOperation(cachedQueue, {
        key: POMODORO_OP_KEY,
        kind: 'pomodoro_stats_save',
        stats: cachedPomodoro,
        queuedAt: new Date().toISOString(),
      });
    }

    hydratedUidRef.current = user.uid;
    dispatch({
      type: 'HYDRATE_USER_DATA',
      assignments: cachedAssignments,
      todos: cachedTodos,
      studyPlan: cachedPlan,
      studyPlanServerVersion: cachedPlanMeta.serverVersion,
      studyPlanServerExists: cachedPlanMeta.serverExists,
      pomodoroStats: cachedPomodoro,
      syncQueue: cachedQueue,
    });
  }, [user]);

  // Persist domain slices to per-user localStorage whenever they change for the hydrated user
  useEffect(() => {
    if (!user || hydratedUidRef.current !== user.uid) return;
    saveLocalAssignments(user.uid, state.assignments);
  }, [user, state.assignments]);

  useEffect(() => {
    if (!user || hydratedUidRef.current !== user.uid) return;
    saveLocalTodos(user.uid, state.todos);
  }, [user, state.todos]);

  useEffect(() => {
    if (!user || hydratedUidRef.current !== user.uid) return;
    saveLocalStudyPlan(user.uid, state.studyPlan);
  }, [user, state.studyPlan]);

  useEffect(() => {
    if (!user || hydratedUidRef.current !== user.uid) return;
    saveStudyPlanMeta(user.uid, {
      serverVersion: state.studyPlanServerVersion,
      serverExists: state.studyPlanServerExists,
    });
  }, [user, state.studyPlanServerVersion, state.studyPlanServerExists]);

  useEffect(() => {
    if (!user || hydratedUidRef.current !== user.uid) return;
    savePomodoroStats(user.uid, state.pomodoro.stats);
  }, [user, state.pomodoro.stats]);

  useEffect(() => {
    if (!user || hydratedUidRef.current !== user.uid) return;
    saveSyncQueue(user.uid, state.syncQueue);
  }, [user, state.syncQueue]);

  // Attach real-time Firestore listeners for Assignments, To-Dos, Pomodoro stats, and Weekly Study Plan
  useEffect(() => {
    if (
      !user ||
      !user.emailVerified ||
      !firebaseAuthReady ||
      firebaseUid !== user.uid
    ) {
      return;
    }

    const unsubAssignments = subscribeUserAssignments(
      user.uid,
      (remoteItems) => {
        dispatch({ type: 'REMOTE_ASSIGNMENTS_RECEIVED', assignments: remoteItems });
      },
      (err) => {
        dispatch({ type: 'SET_SUBSCRIPTION_ERROR', error: err.message });
      }
    );

    const unsubTodos = subscribeUserTodos(
      user.uid,
      (remoteTodos) => {
        dispatch({ type: 'REMOTE_TODOS_RECEIVED', todos: remoteTodos });
      },
      (err) => {
        dispatch({ type: 'SET_SUBSCRIPTION_ERROR', error: err.message });
      }
    );

    const unsubPomodoro = subscribePomodoroStats(
      user.uid,
      (remoteStats) => {
        dispatch({ type: 'REMOTE_POMODORO_STATS_RECEIVED', stats: remoteStats });
      },
      (err) => {
        dispatch({ type: 'SET_SUBSCRIPTION_ERROR', error: err.message });
      }
    );

    const unsubStudyPlan = subscribeStudyPlan(
      user.uid,
      (remotePlan, meta) => {
        dispatch({
          type: 'REMOTE_STUDY_PLAN_RECEIVED',
          plan: remotePlan,
          serverVersion: meta?.serverVersion,
          serverExists: meta?.serverExists,
          hasPendingWrites: meta?.hasPendingWrites,
        });
      },
      (err) => {
        dispatch({ type: 'SET_SUBSCRIPTION_ERROR', error: err.message });
      }
    );

    return () => {
      unsubAssignments();
      unsubTodos();
      unsubPomodoro();
      unsubStudyPlan();
    };
  }, [user, firebaseAuthReady, firebaseUid]);

  // Execute a single queued Firestore write operation
  const executeSyncOperation = useCallback(
    async (uid: string, op: PendingSyncOperation) => {
      switch (op.kind) {
        case 'assignment_upsert':
          await saveAssignmentToFirestore(op.assignment, op.isNew);
          return;
        case 'assignment_toggle':
          await toggleAssignmentInFirestore(uid, op.assignmentId, op.completed);
          return;
        case 'assignment_delete':
          await deleteAssignmentFromFirestore(uid, op.assignmentId);
          return;
        case 'todo_upsert':
          await saveTodoToFirestore(op.todo, op.isNew);
          return;
        case 'todo_toggle':
          await toggleTodoInFirestore(uid, op.todoId, op.completed);
          return;
        case 'todo_delete':
          await deleteTodoFromFirestore(uid, op.todoId);
          return;
        case 'pomodoro_stats_save':
          await savePomodoroStatsToFirestore(uid, op.stats);
          return;
        case 'study_plan_save':
          await saveStudyPlanToFirestore(uid, op.plan, {
            baseServerVersion: op.baseServerVersion,
            basePlanExists: op.basePlanExists,
            allowLegacyTimestampOverwrite: op.allowLegacyTimestampOverwrite,
            expectedLegacyServerPlan: op.expectedLegacyServerPlan,
          });
          return;
      }
    },
    []
  );

  // Flush pending offline/queued writes sequentially whenever online & authenticated
  useEffect(() => {
    if (
      !user ||
      !user.emailVerified ||
      !firebaseAuthReady ||
      firebaseUid !== user.uid
    ) {
      return;
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return;
    }

    const nextRunnable = state.syncQueue.find(
      (op) => !op.failedError && !isConflictOperation(op)
    );
    if (!nextRunnable || syncingRef.current) {
      return;
    }

    let cancelled = false;
    syncingRef.current = true;
    dispatch({ type: 'SYNC_STARTED' });

    void (async () => {
      try {
        await executeSyncOperation(user.uid, nextRunnable);
        if (!cancelled) {
          dispatch({ type: 'SYNC_OP_SUCCEEDED', key: nextRunnable.key });
        }
      } catch (error) {
        if (!cancelled) {
          if (isStudyPlanConflictError(error)) {
            dispatch({
              type: 'SYNC_OP_CONFLICT',
              key: nextRunnable.key,
              conflict: {
                reason: error.reason ?? 'version-mismatch',
                message:
                  error.message ||
                  'Your study plan changed on another device. Both versions are preserved for review.',
                detectedAt: new Date().toISOString(),
                serverPlan: error.serverPlan ?? null,
                serverVersion: error.serverVersion ?? null,
                baseServerVersion: error.baseServerVersion ?? null,
              },
            });
          } else if (!isRetryableNetworkError(error)) {
            const message =
              error instanceof Error ? error.message : 'Cloud sync failed.';
            dispatch({
              type: 'SYNC_OP_FAILED',
              key: nextRunnable.key,
              error: message,
            });
          }
        }
      } finally {
        syncingRef.current = false;
        if (!cancelled) {
          dispatch({ type: 'SYNC_FINISHED' });
        }
      }
    })();

    return () => {
      cancelled = true;
      syncingRef.current = false;
    };
  }, [
    user,
    firebaseAuthReady,
    firebaseUid,
    state.syncQueue,
    executeSyncOperation,
  ]);

  // Automatically resume sync queue when browser regains connectivity
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => {
      dispatch({ type: 'SYNC_RETRY_REQUESTED' });
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, []);

  // Request Notification permission when verified student signs in
  useEffect(() => {
    if (!user || typeof window === 'undefined' || !('Notification' in window)) {
      return;
    }
    dispatch({
      type: 'SET_NOTIFICATION_PERMISSION',
      permission: Notification.permission,
    });
    if (Notification.permission === 'default') {
      try {
        void Notification.requestPermission()
          .then((perm) =>
            dispatch({ type: 'SET_NOTIFICATION_PERMISSION', permission: perm })
          )
          .catch(() => {});
      } catch {
        // Ignore synchronous errors in restricted environments
      }
    }
  }, [user]);

  // Tick every 60s and check 24h deadline reminders
  useEffect(() => {
    if (!user) return;

    const checkReminders = () => {
      const currentNow = new Date();
      dispatch({ type: 'SET_NOW', now: currentNow });

      if (
        typeof window === 'undefined' ||
        !('Notification' in window) ||
        Notification.permission !== 'granted'
      ) {
        return;
      }

      const notified = getNotifiedMap(user.uid);
      for (const item of state.assignments) {
        if (isDueWithin24Hours(item, currentNow) && !notified[item.id]) {
          try {
            new Notification('Assignment due within 24 hours', {
              body: `${item.subject}: ${item.title}`,
              tag: `due-24h-${item.id}`,
            });
            markAssignmentNotified(user.uid, item.id);
          } catch {
            // Ignore notification failures in restricted webviews
          }
        }
      }
    };

    checkReminders();
    const intervalId = window.setInterval(checkReminders, 60_000);
    return () => window.clearInterval(intervalId);
  }, [user, state.assignments]);

  // Centralized 1-second Pomodoro countdown (survives Dashboard <-> Focus tab switches)
  useEffect(() => {
    if (!state.pomodoro.isRunning) return;
    const timerId = window.setInterval(() => {
      dispatch({ type: 'POMODORO_TICK' });
    }, 1000);
    return () => window.clearInterval(timerId);
  }, [state.pomodoro.isRunning]);

  // Centralized Pomodoro phase completion handler (updates Overview stats immediately)
  useEffect(() => {
    if (!state.pomodoro.isRunning || state.pomodoro.secondsLeft > 0) return;

    const activeAssignment = state.assignments.find(
      (a) => !a.completed && a.id === state.pomodoro.selectedAssignmentId
    );
    const completedPhase = state.pomodoro.phase;
    const nowIso = new Date().toISOString();

    playCompletionChime();
    dispatch({
      type: 'POMODORO_PHASE_COMPLETED',
      sessionDate: nowIso.slice(0, 10),
      queuedAt: nowIso,
      completedAssignmentTitle: activeAssignment?.title ?? null,
    });

    if (
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted'
    ) {
      try {
        new Notification(
          completedPhase === 'focus'
            ? 'Pomodoro focus complete'
            : 'Break time finished',
          {
            body:
              completedPhase === 'focus'
                ? activeAssignment
                  ? `Focus block done for "${activeAssignment.title}".`
                  : 'Focus block complete. Time for a break.'
                : 'Break finished. Ready for your next focus block.',
            tag: 'pomodoro-phase-complete',
          }
        );
      } catch {
        // Ignore restricted notification errors
      }
    }
  }, [
    state.pomodoro.isRunning,
    state.pomodoro.secondsLeft,
    state.pomodoro.phase,
    state.pomodoro.selectedAssignmentId,
    state.assignments,
  ]);

  // Keep browser document.title synchronized while Pomodoro runs
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (state.pomodoro.isRunning) {
      document.title = `${formatTimerSeconds(state.pomodoro.secondsLeft)} · ${POMODORO_PHASE_LABELS[state.pomodoro.phase]} — ${BASE_TITLE}`;
    } else {
      document.title = BASE_TITLE;
    }
    return () => {
      document.title = BASE_TITLE;
    };
  }, [state.pomodoro.isRunning, state.pomodoro.secondsLeft, state.pomodoro.phase]);

  // Derived selectors
  const sortedAssignments = useMemo(
    () => sortAssignmentsByDueDate(state.assignments),
    [state.assignments]
  );

  const filteredAssignments = useMemo(() => {
    const byTab = filterAssignments(sortedAssignments, state.filter);
    const q = state.searchQuery.trim().toLowerCase();
    if (!q) return byTab;
    return byTab.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.subject.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q)
    );
  }, [sortedAssignments, state.filter, state.searchQuery]);

  const pendingAssignments = useMemo(
    () => sortedAssignments.filter((a) => !a.completed),
    [sortedAssignments]
  );

  const dueWithin24h = useMemo(
    () => pendingAssignments.filter((a) => isDueWithin24Hours(a, state.now)),
    [pendingAssignments, state.now]
  );

  const stats = useMemo<AssignmentStats>(() => {
    let overdue = 0;
    let dueSoon = 0;
    let safe = 0;
    let completed = 0;

    for (const item of state.assignments) {
      const status = getDeadlineStatus(item, state.now);
      if (status === 'overdue') overdue += 1;
      else if (status === 'due_soon') dueSoon += 1;
      else if (status === 'safe') safe += 1;
      else completed += 1;
    }

    return { overdue, dueSoon, safe, completed };
  }, [state.assignments, state.now]);

  const sortedTodos = useMemo(() => sortTodos(state.todos), [state.todos]);
  const todoMetrics = useMemo(() => getTodoMetrics(state.todos), [state.todos]);
  const syncStatus = useMemo(
    () => getSyncStatusSummary(state.syncQueue, state.isSyncing),
    [state.syncQueue, state.isSyncing]
  );

  // Actions
  const setActiveTab = useCallback((tab: ActiveTab) => {
    dispatch({ type: 'SET_ACTIVE_TAB', tab });
  }, []);

  const setFilter = useCallback((filter: AssignmentFilter) => {
    dispatch({ type: 'SET_FILTER', filter });
  }, []);

  const setSearchQuery = useCallback((query: string) => {
    dispatch({ type: 'SET_SEARCH_QUERY', query });
  }, []);

  const openAssignmentModal = useCallback((editing: Assignment | null = null) => {
    dispatch({ type: 'OPEN_ASSIGNMENT_MODAL', editing });
  }, []);

  const closeAssignmentModal = useCallback(() => {
    dispatch({ type: 'CLOSE_ASSIGNMENT_MODAL' });
  }, []);

  const saveAssignment = useCallback(
    (input: AssignmentFormInput, existingId?: string) => {
      if (!user) return;
      const timestamp = new Date().toISOString();
      const isNew = !existingId;
      const existing = existingId
        ? state.assignments.find((a) => a.id === existingId)
        : undefined;

      const assignment: Assignment = existingId
        ? {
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
          }
        : {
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

      dispatch({
        type: 'ASSIGNMENT_SAVED',
        assignment,
        isNew,
        queuedAt: timestamp,
      });
    },
    [user, state.assignments]
  );

  const toggleAssignmentDone = useCallback(
    (assignment: Assignment) => {
      if (!user) return;
      const timestamp = new Date().toISOString();
      dispatch({
        type: 'ASSIGNMENT_TOGGLED',
        assignmentId: assignment.id,
        completed: !assignment.completed,
        updatedAt: timestamp,
        queuedAt: timestamp,
      });
    },
    [user]
  );

  const deleteAssignment = useCallback(
    (assignment: Assignment) => {
      if (!user) return;
      dispatch({
        type: 'ASSIGNMENT_DELETED',
        assignmentId: assignment.id,
        queuedAt: new Date().toISOString(),
      });
    },
    [user]
  );

  const loadSampleAssignments = useCallback(() => {
    if (!user) return;
    const samples = createSampleAssignments(user.uid);
    dispatch({
      type: 'ASSIGNMENTS_SAMPLES_LOADED',
      samples,
      queuedAt: new Date().toISOString(),
    });
  }, [user]);

  const addTodo = useCallback(
    (text: string) => {
      if (!user) return;
      const now = new Date();
      const todo = createTodoItem(user.uid, text, now);
      dispatch({
        type: 'TODO_ADDED',
        todo,
        queuedAt: now.toISOString(),
      });
    },
    [user]
  );

  const toggleTodo = useCallback(
    (todo: TodoItem) => {
      if (!user) return;
      const timestamp = new Date().toISOString();
      dispatch({
        type: 'TODO_TOGGLED',
        todoId: todo.id,
        completed: !todo.completed,
        updatedAt: timestamp,
        queuedAt: timestamp,
      });
    },
    [user]
  );

  const deleteTodo = useCallback(
    (todoId: string) => {
      if (!user) return;
      dispatch({
        type: 'TODO_DELETED',
        todoId,
        queuedAt: new Date().toISOString(),
      });
    },
    [user]
  );

  const clearCompletedTodos = useCallback(() => {
    if (!user) return;
    dispatch({
      type: 'TODOS_CLEARED_COMPLETED',
      queuedAt: new Date().toISOString(),
    });
  }, [user]);

  const saveStudyPlan = useCallback(
    (plan: StudyPlanResponse) => {
      if (!user) return;
      dispatch({
        type: 'STUDY_PLAN_SAVED',
        plan,
        queuedAt: new Date().toISOString(),
      });
    },
    [user]
  );

  const resolveStudyPlanConflict = useCallback(
    (resolution: 'keep_local' | 'keep_latest_local' | 'keep_server') => {
      if (!user) return;
      const resolvedAt = new Date().toISOString();
      const preview = resolveStudyPlanConflictInQueue(
        state.syncQueue,
        resolution,
        resolvedAt
      );
      if (preview.resolved && preview.discardedPlans.length > 0) {
        appendStudyPlanConflictBackup(user.uid, {
          savedAt: resolvedAt,
          resolution: resolution === 'keep_server' ? 'keep_server' : 'keep_local',
          keptPlan: preview.keptPlan,
          discardedPlans: preview.discardedPlans,
        });
      }
      dispatch({
        type: 'STUDY_PLAN_CONFLICT_RESOLVED',
        resolution,
        resolvedAt,
      });
    },
    [user, state.syncQueue]
  );

  const togglePomodoroRunning = useCallback(() => {
    dispatch({ type: 'POMODORO_TOGGLE_RUNNING' });
  }, []);

  const selectPomodoroPhase = useCallback((phase: PomodoroPhase) => {
    dispatch({ type: 'POMODORO_SELECT_PHASE', phase });
  }, []);

  const resetPomodoro = useCallback(() => {
    dispatch({ type: 'POMODORO_RESET' });
  }, []);

  const skipPomodoroPhase = useCallback(() => {
    dispatch({ type: 'POMODORO_SKIP_PHASE' });
  }, []);

  const selectPomodoroAssignment = useCallback((assignmentId: string) => {
    dispatch({ type: 'POMODORO_SELECT_ASSIGNMENT', assignmentId });
  }, []);

  const focusAssignment = useCallback((assignment: Assignment) => {
    dispatch({ type: 'POMODORO_FOCUS_ASSIGNMENT', assignmentId: assignment.id });
  }, []);

  const requestNotifications = useCallback(async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    try {
      const perm = await Notification.requestPermission();
      dispatch({ type: 'SET_NOTIFICATION_PERMISSION', permission: perm });
    } catch {
      // Ignore browser block
    }
  }, []);

  const retrySync = useCallback(() => {
    dispatch({ type: 'SYNC_RETRY_REQUESTED' });
  }, []);

  const value = useMemo<PlannerContextValue>(
    () => ({
      user,
      assignments: state.assignments,
      sortedAssignments,
      filteredAssignments,
      pendingAssignments,
      dueWithin24h,
      stats,
      todos: state.todos,
      sortedTodos,
      todoMetrics,
      studyPlan: state.studyPlan,
      pomodoro: state.pomodoro,
      filter: state.filter,
      searchQuery: state.searchQuery,
      activeTab: state.activeTab,
      isAssignmentModalOpen: state.isAssignmentModalOpen,
      editingAssignment: state.editingAssignment,
      now: state.now,
      notificationPermission: state.notificationPermission,
      syncStatus,
      subscriptionError: state.subscriptionError,
      setActiveTab,
      setFilter,
      setSearchQuery,
      openAssignmentModal,
      closeAssignmentModal,
      saveAssignment,
      toggleAssignmentDone,
      deleteAssignment,
      loadSampleAssignments,
      addTodo,
      toggleTodo,
      deleteTodo,
      clearCompletedTodos,
      saveStudyPlan,
      resolveStudyPlanConflict,
      togglePomodoroRunning,
      selectPomodoroPhase,
      resetPomodoro,
      skipPomodoroPhase,
      selectPomodoroAssignment,
      focusAssignment,
      requestNotifications,
      retrySync,
    }),
    [
      user,
      state.assignments,
      sortedAssignments,
      filteredAssignments,
      pendingAssignments,
      dueWithin24h,
      stats,
      state.todos,
      sortedTodos,
      todoMetrics,
      state.studyPlan,
      state.pomodoro,
      state.filter,
      state.searchQuery,
      state.activeTab,
      state.isAssignmentModalOpen,
      state.editingAssignment,
      state.now,
      state.notificationPermission,
      syncStatus,
      state.subscriptionError,
      setActiveTab,
      setFilter,
      setSearchQuery,
      openAssignmentModal,
      closeAssignmentModal,
      saveAssignment,
      toggleAssignmentDone,
      deleteAssignment,
      loadSampleAssignments,
      addTodo,
      toggleTodo,
      deleteTodo,
      clearCompletedTodos,
      saveStudyPlan,
      resolveStudyPlanConflict,
      togglePomodoroRunning,
      selectPomodoroPhase,
      resetPomodoro,
      skipPomodoroPhase,
      selectPomodoroAssignment,
      focusAssignment,
      requestNotifications,
      retrySync,
    ]
  );

  return (
    <PlannerContext.Provider value={value}>{children}</PlannerContext.Provider>
  );
};

export function usePlanner(): PlannerContextValue {
  const ctx = useContext(PlannerContext);
  if (!ctx) {
    throw new Error('usePlanner must be used within a PlannerProvider.');
  }
  return ctx;
}
