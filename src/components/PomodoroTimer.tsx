import React from 'react';
import { Pause, Play, RotateCcw, SkipForward, Timer } from 'lucide-react';
import { usePlanner } from '../context/PlannerContext';
import {
  formatTimerSeconds,
  getPomodoroProgress,
  POMODORO_DURATIONS_SEC,
  POMODORO_PHASE_LABELS,
  type PomodoroPhase,
} from '../utils/pomodoro';

const PHASES: PomodoroPhase[] = ['focus', 'short_break', 'long_break'];

export const PomodoroTimer: React.FC = () => {
  const {
    pomodoro,
    pendingAssignments,
    togglePomodoroRunning,
    selectPomodoroPhase,
    resetPomodoro,
    skipPomodoroPhase,
    selectPomodoroAssignment,
  } = usePlanner();

  const {
    phase,
    secondsLeft,
    isRunning,
    selectedAssignmentId,
    stats,
    statusNotice,
  } = pomodoro;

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

        <p
          data-testid="pomodoro-stats-summary"
          className="text-xs text-[#6B7280] tabular-nums"
        >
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
              onClick={() => selectPomodoroPhase(item)}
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
          onChange={(e) => selectPomodoroAssignment(e.target.value)}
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
          onClick={togglePomodoroRunning}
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
          onClick={resetPomodoro}
          aria-label="Reset timer"
          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-2xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
        >
          <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Reset</span>
        </button>

        <button
          type="button"
          onClick={skipPomodoroPhase}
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
