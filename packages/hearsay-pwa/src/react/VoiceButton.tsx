import {
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from "react";

export type VoiceButtonMode = "press-release" | "press-drag-lock";

// On a phone, a press-and-drag would otherwise scroll the page (which cancels the
// pointer and so the recording), and a long press would select text or open the
// iOS callout menu. A consumer `style` is spread over these.
const TOUCH_STYLE: CSSProperties = {
  touchAction: "none",
  userSelect: "none",
  WebkitUserSelect: "none",
  WebkitTouchCallout: "none",
};

/**
 * Every native `<button>` prop is passed through. Handlers for the events the button
 * uses itself (pointer, keyboard, `contextmenu`) are called before its own handling.
 * `type` is always `"button"`.
 */
export interface VoiceButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type"> {
  mode: VoiceButtonMode;
  lockThreshold?: number;
  onStart: () => void;
  onStop: () => void;
  /** Only ever called with `true` — there is no built-in unlock path; the consumer's
   * lock-region UI is responsible for calling `stop()` directly to end a locked recording. */
  onLockChange?: (locked: boolean) => void;
}

export function VoiceButton({
  mode,
  lockThreshold = 80,
  onStart,
  onStop,
  onLockChange,
  style,
  disabled,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onKeyDown,
  onKeyUp,
  onContextMenu,
  ...buttonProps
}: VoiceButtonProps) {
  const startYRef = useRef<number | null>(null);
  const [locked, setLocked] = useState(false);

  // A disabled button gets no more pointerup/keyup, so a press held while it becomes
  // disabled would never end: end it here. A locked recording was already released
  // (startYRef is null) and is left to the consumer's lock UI.
  useEffect(() => {
    if (disabled && startYRef.current !== null) {
      startYRef.current = null;
      setLocked(false);
      onStop();
    }
    // onStop is left out on purpose: only a change of `disabled` should end the press.
  }, [disabled]);

  const handlePointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    onPointerDown?.(e);
    if (disabled) return;
    // Ignore a second simultaneous pointer (e.g. a second finger) while already tracking one.
    if (startYRef.current !== null) return;
    if (e.button !== 0) return;
    // Optional chaining: always present in evergreen browsers (this is a PWA target),
    // absent only in the test environment (happy-dom) and some legacy embedded WebViews.
    // If genuinely absent at runtime, the drag-lock gesture silently stops tracking once
    // the finger leaves the button's bounds — press-release mode is unaffected.
    e.currentTarget.setPointerCapture?.(e.pointerId);
    startYRef.current = e.clientY;
    setLocked(false);
    onStart();
  };

  const handlePointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    onPointerMove?.(e);
    if (mode !== "press-drag-lock" || startYRef.current === null || locked) return;
    const delta = startYRef.current - e.clientY;
    if (delta > lockThreshold) {
      setLocked(true);
      onLockChange?.(true);
    }
  };

  const handlePointerUp = (e: PointerEvent<HTMLButtonElement>) => {
    onPointerUp?.(e);
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    startYRef.current = null;
    if (mode === "press-drag-lock" && locked) return;
    onStop();
  };

  const handlePointerCancel = (e: PointerEvent<HTMLButtonElement>) => {
    onPointerCancel?.(e);
    startYRef.current = null;
    setLocked(false);
    onStop();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    onKeyDown?.(e);
    if (disabled) return;
    if ((e.key === " " || e.key === "Enter") && startYRef.current === null) {
      e.preventDefault();
      startYRef.current = 0; // sentinel: keyboard-activated, not a real pointer position
      onStart();
    }
  };

  const handleKeyUp = (e: KeyboardEvent<HTMLButtonElement>) => {
    onKeyUp?.(e);
    if (e.key === " " || e.key === "Enter") {
      startYRef.current = null;
      onStop();
    }
  };

  const handleContextMenu = (e: MouseEvent<HTMLButtonElement>) => {
    onContextMenu?.(e);
    e.preventDefault();
  };

  return (
    <button
      {...buttonProps}
      type="button"
      disabled={disabled}
      style={{ ...TOUCH_STYLE, ...style }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onKeyDown={handleKeyDown}
      onKeyUp={handleKeyUp}
      onContextMenu={handleContextMenu}
    />
  );
}
