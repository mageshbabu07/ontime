import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, SkipForward, Timer } from 'lucide-react';
import type { Assignment } from '../types';
import {
  formatTimerSeconds,
  getNextPomodoroPhase,
  getPomodoroProgress,
  pickDefaultFocusAssignmentId,
  POMODORO_DURATIONS_SEC,
  POMODORO_PHASE_LABELS,
  type PomodoroPhase,
} from '../utils/pomodoro';
import { loadPomodoroStats, savePomodoroStats } from '../utils/storage';

interface PomodoroTimerProps {
  userId: string;
  pendingAssignments: Assignment[];
  focusTrigger?: { assignmentId: string; nonce: number } | null;
}

const PHASES: PomodoroPhase[] = ['focus', 'short_break', 'long_break'];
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

export const PomodoroTimer: React.FC<PomodoroTimerProps> = ({
  userId,
  pendingAssignments,
  focusTrigger,
}) => {
  const [phase, setPhase] = useState<PomodoroPhase>('focus');
  const [secondsLeft, setSecondsLeft] = useState<number>(
    POMODORO_DURATIONS_SEC.focus
  );
  const [isRunning, setIsRunning] = useState(false);
  const [selectedAssignmentId, setSelectedAssignmentId] = useState<string | null>(
    () => pickDefaultFocusAssignmentId(pendingAssignments, null)
  );
  const [stats, setStats] = useState(() => loadPomodoroStats(userId));
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const lastTriggerNonceRef = useRef<number>(0);

  // Sync stats when user changes
  useEffect(() => {
    setStats(loadPomodoroStats(userId));
    setIsRunning(false);
    setPhase('focus');
    setSecondsLeft(POMODORO_DURATIONS_SEC.focus);
    setStatusNotice(null);
  }, [userId]);

  // Keep selected assignment aligned with pending assignments list
  useEffect(() => {
    setSelectedAssignmentId((prev) => {
      if (prev === '__general__') return prev;
      return pickDefaultFocusAssignmentId(pendingAssignments, prev);
    });
  }, [pendingAssignments]);

  // Respond when user clicks "Focus" on an assignment card
  useEffect(() => {
    if (!focusTrigger || focusTrigger.nonce === lastTriggerNonceRef.current) {
      return;
    }
    lastTriggerNonceRef.current = focusTrigger.nonce;
    setSelectedAssignmentId(focusTrigger.assignmentId);
    setPhase('focus');
    setSecondsLeft(POMODORO_DURATIONS_SEC.focus);
    setIsRunning(true);
    setStatusNotice(null);
  }, [focusTrigger]);

  const selectedAssignment = useMemo(
    () =>
      pendingAssignments.find((item) => item.id === selectedAssignmentId) ?? null,
    [pendingAssignments, selectedAssignmentId]
  );

  // Countdown tick
  useEffect(() => {
    if (!isRunning) return;

    const timerId = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => window.clearInterval(timerId);
  }, [isRunning]);

  // Handle phase completion when countdown reaches 0
  useEffect(() => {
    if (!isRunning || secondsLeft > 0) return;

    setIsRunning(false);
    playCompletionChime();

    let nextCompleted = stats.completedSessions;
    if (phase === 'focus') {
      nextCompleted = stats.completedSessions + 1;
      const nextStats = {
        completedSessions: nextCompleted,
        totalFocusMinutes: stats.totalFocusMinutes + 25,
        lastSessionDate: new Date().toISOString().slice(0, 10),
      };
      setStats(nextStats);
      savePomodoroStats(userId, nextStats);
    }

    const nextPhase = getNextPomodoroPhase(
      phase,
      phase === 'focus' ? stats.completedSessions : nextCompleted
    );

    const finishedLabel =
      phase === 'focus'
        ? selectedAssignment
          ? `Focus block done for "${selectedAssignment.title}". Time for a ${POMODORO_PHASE_LABELS[nextPhase].toLowerCase()}.`
          : `Focus block complete. Time for a ${POMODORO_PHASE_LABELS[nextPhase].toLowerCase()}.`
        : 'Break finished. Ready for your next focus block.';

    setStatusNotice(finishedLabel);
    setPhase(nextPhase);
    setSecondsLeft(POMODORO_DURATIONS_SEC[nextPhase]);

    if (
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'granted'
    ) {
      try {
        new Notification(
          phase === 'focus' ? 'Pomodoro focus complete' : 'Break time finished',
          {
            body: finishedLabel,
            tag: 'pomodoro-phase-complete',
          }
        );
      } catch {
        // Ignore restricted notification errors
      }
    }
  }, [isRunning, secondsLeft, phase, stats, userId, selectedAssignment]);

  // Update browser tab title while timer runs
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (isRunning) {
      document.title = `${formatTimerSeconds(secondsLeft)} · ${POMODORO_PHASE_LABELS[phase]} — ${BASE_TITLE}`;
    } else {
      document.title = BASE_TITLE;
    }
    return () => {
      document.title = BASE_TITLE;
    };
  }, [isRunning, secondsLeft, phase]);

  const handleSelectPhase = (nextPhase: PomodoroPhase) => {
    setIsRunning(false);
    setPhase(nextPhase);
    setSecondsLeft(POMODORO_DURATIONS_SEC[nextPhase]);
    setStatusNotice(null);
  };

  const handleReset = () => {
    setIsRunning(false);
    setSecondsLeft(POMODORO_DURATIONS_SEC[phase]);
    setStatusNotice(null);
  };

  const handleSkip = () => {
    setIsRunning(false);
    const nextPhase = getNextPomodoroPhase(phase, stats.completedSessions);
    setPhase(nextPhase);
    setSecondsLeft(POMODORO_DURATIONS_SEC[nextPhase]);
    setStatusNotice(null);
  };

  const totalSeconds = POMODORO_DURATIONS_SEC[phase];
  const progressPercent = getPomodoroProgress(secondsLeft, totalSeconds);
  const isBreak = phase !== 'focus';

  return (
    <section
      aria-label="Pomodoro study timer"
      data-testid="pomodoro-timer"
      className="rounded-2xl border border-slate-100 bg-white p-5 shadow-[0_4px_16px_rgba(15,23,42,0.04)]"
    >
      {/* Header & unboxed session metadata */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Timer className="h-4 w-4 text-[#2456F5] shrink-0" aria-hidden="true" />
          <h2 className="font-display text-base font-bold text-[#111827]">
            Pomodoro timer
          </h2>
        </div>

        <p className="text-xs text-[#6B7280] tabular-nums">
          {stats.completedSessions}{' '}
          {stats.completedSessions === 1 ? 'session' : 'sessions'}
          <span aria-hidden="true"> · </span>
          {stats.totalFocusMinutes}m focused
        </p>
      </div>

      {/* Phase segmented control */}
      <div
        role="tablist"
        aria-label="Timer mode"
        className="mt-3.5 grid grid-cols-3 gap-1 rounded-xl bg-[#F8F9FB] p-1"
      >
        {PHASES.map((item) => {
          const active = phase === item;
          return (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => handleSelectPhase(item)}
              className={`min-h-[36px] rounded-lg px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#2456F5] text-white shadow-sm'
                  : 'text-[#6B7280] hover:text-[#111827]'
              }`}
            >
              {POMODORO_PHASE_LABELS[item]}
            </button>
          );
        })}
      </div>

      {/* Assignment focus selector */}
      <div className="mt-3.5">
        <label
          htmlFor="pomodoro-assignment-select"
          className="block text-xs font-medium text-slate-600"
        >
          Focusing on
        </label>
        <select
          id="pomodoro-assignment-select"
          value={selectedAssignmentId ?? '__general__'}
          onChange={(e) => {
            const val = e.target.value;
            setSelectedAssignmentId(val);
            setStatusNotice(null);
          }}
          className="mt-1 block min-h-[42px] w-full rounded-2xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500/20"
        >
          {pendingAssignments.map((item) => (
            <option key={item.id} value={item.id}>
              {item.subject}: {item.title}
            </option>
          ))}
          <option value="__general__">General study session</option>
        </select>
      </div>

      {/* Countdown readout & progress bar */}
      <div className="mt-4 border-t border-slate-100 pt-4">
        <div className="flex items-baseline justify-between gap-4">
          <div
            role="timer"
            aria-live="off"
            data-testid="pomodoro-display"
            className="font-mono text-4xl font-bold tracking-tight text-slate-900 tabular-nums"
          >
            {formatTimerSeconds(secondsLeft)}
          </div>
          <span className="text-xs font-medium text-slate-500">
            {isRunning
              ? isBreak
                ? 'Break running'
                : 'Focus running'
              : POMODORO_PHASE_LABELS[phase]}
          </span>
        </div>

        <div
          className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-100"
          role="progressbar"
          aria-valuenow={progressPercent}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Pomodoro session progress"
        >
          <div
            className={`h-full transition-[width] duration-300 ${
              isBreak ? 'bg-emerald-600' : 'bg-[#2456F5]'
            }`}
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      </div>

      {statusNotice && (
        <p
          role="status"
          className="mt-3 text-xs font-medium text-emerald-800"
        >
          {statusNotice}
        </p>
      )}

      {/* Action buttons */}
      <div className="mt-4 flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            setStatusNotice(null);
            setIsRunning((prev) => !prev);
          }}
          className={`inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold text-white transition-colors whitespace-nowrap ${
            isBreak
              ? 'bg-emerald-700 hover:bg-emerald-800'
              : 'bg-[#222325] hover:bg-[#111827]'
          }`}
        >
          {isRunning ? (
            <>
              <Pause className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Pause</span>
            </>
          ) : (
            <>
              <Play className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Start</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={handleReset}
          aria-label="Reset timer"
          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-2xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
        >
          <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Reset</span>
        </button>

        <button
          type="button"
          onClick={handleSkip}
          aria-label="Skip to next phase"
          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-2xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
        >
          <SkipForward className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Skip</span>
        </button>
      </div>
    </section>
  );
};
