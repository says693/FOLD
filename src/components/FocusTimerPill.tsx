import { useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, Timer } from 'lucide-react';

const STORAGE_KEY = 'fold.focusMinutes';

function localDateKey(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function readFocusMinutes(date: string): number {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const value: unknown = raw ? JSON.parse(raw) : null;
    if (typeof value !== 'object' || value === null) return 0;
    const minutes = (value as Record<string, unknown>)[date];
    return typeof minutes === 'number' && Number.isFinite(minutes) && minutes >= 0 ? minutes : 0;
  } catch {
    return 0;
  }
}

function writeFocusMinutes(date: string, minutes: number): void {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const value: unknown = raw ? JSON.parse(raw) : null;
    const records = typeof value === 'object' && value !== null
      ? value as Record<string, unknown>
      : {};
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...records, [date]: minutes }));
  } catch {
    // The timer still works for this session if browser storage is unavailable.
  }
}

const presets = [
  { minutes: 15, mode: 'focus' as const, label: '15 分钟' },
  { minutes: 25, mode: 'focus' as const, label: '25 分钟' },
  { minutes: 5, mode: 'break' as const, label: '5 分钟短休' },
];

export function FocusTimerPill({ compact = false }: { compact?: boolean }) {
  const [todayDate, setTodayDate] = useState(localDateKey);
  const [todayMinutes, setTodayMinutes] = useState(() => readFocusMinutes(localDateKey()));
  const [secondsLeft, setSecondsLeft] = useState(25 * 60);
  const [selectedMinutes, setSelectedMinutes] = useState(25);
  const [timerMode, setTimerMode] = useState<'focus' | 'break'>('focus');
  const [isRunning, setIsRunning] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const controlRef = useRef<HTMLDivElement>(null);
  const endAtRef = useRef<number | null>(null);

  useEffect(() => {
    const dateInterval = window.setInterval(() => setTodayDate(localDateKey()), 60_000);
    return () => window.clearInterval(dateInterval);
  }, []);

  useEffect(() => {
    setTodayMinutes(readFocusMinutes(todayDate));
  }, [todayDate]);

  useEffect(() => {
    if (!isRunning) return;
    const updateRemaining = () => {
      if (endAtRef.current === null) return;
      setSecondsLeft(Math.max(0, Math.ceil((endAtRef.current - Date.now()) / 1000)));
    };
    const interval = window.setInterval(updateRemaining, 1000);
    document.addEventListener('visibilitychange', updateRemaining);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', updateRemaining);
    };
  }, [isRunning]);

  useEffect(() => {
    if (!isRunning || secondsLeft !== 0) return;
    endAtRef.current = null;
    setIsRunning(false);
    if (timerMode === 'focus') {
      const date = localDateKey();
      const nextMinutes = readFocusMinutes(date) + selectedMinutes;
      writeFocusMinutes(date, nextMinutes);
      setTodayDate(date);
      setTodayMinutes(nextMinutes);
    }
  }, [isRunning, secondsLeft, selectedMinutes, timerMode]);

  useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !controlRef.current?.contains(event.target)) {
        setIsOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen]);

  const minutes = Math.floor(secondsLeft / 60);
  const seconds = secondsLeft % 60;
  const timerLabel = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;

  function choosePreset(preset: (typeof presets)[number]) {
    endAtRef.current = null;
    setIsRunning(false);
    setSelectedMinutes(preset.minutes);
    setTimerMode(preset.mode);
    setSecondsLeft(preset.minutes * 60);
  }

  function toggleTimer() {
    if (isRunning) {
      if (endAtRef.current !== null) {
        const remaining = Math.max(0, Math.ceil((endAtRef.current - Date.now()) / 1000));
        setSecondsLeft(remaining);
        // Let the completion effect record a session that has already ended.
        if (remaining === 0) return;
      }
      endAtRef.current = null;
      setIsRunning(false);
      return;
    }
    const remaining = secondsLeft === 0 ? selectedMinutes * 60 : secondsLeft;
    setSecondsLeft(remaining);
    endAtRef.current = Date.now() + remaining * 1000;
    setIsRunning(true);
  }

  function resetTimer() {
    endAtRef.current = null;
    setIsRunning(false);
    setSecondsLeft(selectedMinutes * 60);
  }

  return (
    <div className="focus-timer-control" ref={controlRef}>
      <button
        type="button"
        className="focus-timer-pill"
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        aria-label={`打开专注计时器，剩余 ${timerLabel}`}
        onClick={() => setIsOpen((open) => !open)}
      >
        <Timer size={15} aria-hidden="true" />
        <span>{timerLabel}</span>
        {!compact ? <span className="focus-timer-total">今日 {todayMinutes} 分</span> : null}
      </button>

      {isOpen ? (
        <div className="focus-timer-menu" role="dialog" aria-label="专注计时器">
          <div className="focus-timer-menu-head">
            <div>
              <strong>{timerLabel}</strong>
              <span>{timerMode === 'focus' ? '专注时间' : '短休时间'}</span>
            </div>
            <span className="focus-timer-today">今日专注 {todayMinutes} 分钟</span>
          </div>
          <div className="focus-timer-presets" role="group" aria-label="选择计时长度">
            {presets.map((preset) => (
              <button
                key={`${preset.mode}-${preset.minutes}`}
                type="button"
                className="btn btn-ghost"
                aria-pressed={selectedMinutes === preset.minutes && timerMode === preset.mode}
                onClick={() => choosePreset(preset)}
              >
                {preset.label}
              </button>
            ))}
          </div>
          <div className="focus-timer-controls">
            <button type="button" className="btn btn-primary" onClick={toggleTimer}>
              {isRunning ? <Pause size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
              {isRunning ? '暂停' : '开始'}
            </button>
            <button type="button" className="btn btn-subtle" onClick={resetTimer}>
              <RotateCcw size={14} aria-hidden="true" />
              重置
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
