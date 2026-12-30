"use client";

/*
 * GamePanel console UI kit — Product UI 4-tier geometric shape system.
 *   page #F5F7FD · surface #FFFFFF · line #E3E6F2 · cobalt #2B3AE8 (only accent)
 *   ink #14161F · muted #5B6075 · success #1F9D55 · warning #B54708 · danger #D92D20
 * Shape rule: containers are 16px (rounded-2xl), controls/buttons/inputs/segmented tracks are 8px (rounded-lg),
 * tags/status/segmented thumbs are 6px (rounded-md), and rounded-full is reserved for status dots, progress bars,
 * switches, and avatars.
 * Monospace only for addresses, ports, image names and file paths (use <Mono>).
 */

import Link from "next/link";
import {
  ButtonHTMLAttributes,
  Fragment,
  forwardRef,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { motion } from "motion/react";
import { AlertTriangle, Check, Copy, Eye, EyeOff, Info, Loader2, MoreHorizontal, X } from "lucide-react";
import { phaseLabel } from "../../console/lib/format";
import { useWebI18n, trWeb } from "@/app/lib/i18n";

export const focusRing =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gp-accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-white";

const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(" ");

// ------------------------------------------------------------------ buttons
type Variant = "primary" | "secondary" | "ghost" | "danger" | "danger-solid";
type Size = "sm" | "md" | "lg";

const VARIANT: Record<Variant, string> = {
  primary:
    "bg-[var(--gp-accent)] text-white hover:bg-[var(--gp-accent-hover)] shadow-[0_10px_24px_-12px_rgba(20,22,31,0.35)] disabled:bg-[#EEF0F7] disabled:text-[#8A90A6] disabled:shadow-none disabled:opacity-100",
  secondary: "bg-white text-[#14161F] border border-[#D5DAEE] hover:border-[var(--gp-accent)] hover:text-[var(--gp-accent)]",
  ghost: "text-[#3D4258] hover:bg-[var(--gp-accent-soft)] hover:text-[#14161F]",
  danger: "bg-white text-[#D92D20] border border-[#F4C7C3] hover:bg-[#FEF3F2]",
  "danger-solid":
    "bg-[#D92D20] text-white hover:bg-[#B42318] shadow-[0_10px_24px_-12px_rgba(217,45,32,0.72)] disabled:bg-[#EEF0F7] disabled:text-[#8A90A6] disabled:shadow-none disabled:opacity-100",
};
const SIZE: Record<Size, string> = {
  sm: "h-8 px-3 text-[13px] gap-1.5",
  md: "h-9 px-3.5 text-sm gap-1.5",
  lg: "h-11 px-5 text-[15px] gap-2",
};

export function buttonClass(variant: Variant = "secondary", size: Size = "md", extra?: string) {
  return cx(
    "inline-flex shrink-0 items-center justify-center rounded-lg font-medium whitespace-nowrap transition-[background-color,border-color,color,transform] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60 disabled:active:scale-100",
    VARIANT[variant],
    SIZE[size],
    focusRing,
    extra,
  );
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  icon?: ReactNode;
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "secondary", size = "md", icon, loading, className, children, disabled, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      className={buttonClass(variant, size, className)}
      {...rest}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : icon}
      {children}
    </button>
  );
});

export function LinkButton({
  href,
  variant = "secondary",
  size = "md",
  icon,
  className,
  children,
}: {
  href: string;
  variant?: Variant;
  size?: Size;
  icon?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Link href={href} className={buttonClass(variant, size, className)}>
      {icon}
      {children}
    </Link>
  );
}

export const IconButton = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & { label: string }
>(function IconButton({ label, className, children, ...rest }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      aria-label={label}
      title={label}
      className={cx(
        "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#F1F3FB] text-[#3D4258] transition-colors hover:bg-[var(--gp-accent-soft)] hover:text-[var(--gp-accent)] active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-50",
        focusRing,
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
});

// -------------------------------------------------------------- containers
export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={cx(
        "gp-console-card rounded-2xl border border-[#E3E6F2] bg-white shadow-[0_12px_32px_-24px_rgba(43,58,232,0.35)]",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function CardHeader({
  title,
  description,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div
      className={cx(
        "flex flex-wrap justify-between gap-3 border-b border-[#EEF0F7] px-4 sm:px-6",
        description ? "items-start py-4 sm:py-5" : "items-center py-3.5 sm:py-4",
      )}
    >
      <div className="min-w-0 flex-1">
        <h2 className="text-base font-semibold text-[#14161F]">{title}</h2>
        {description && <p className="mt-1 text-sm text-[#5B6075]">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 max-w-full flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function PageHeader({
  title,
  description,
  actions,
  mobileStackActions = false,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  mobileStackActions?: boolean;
}) {
  if (mobileStackActions) {
    return (
      <div className="gp-page-header mb-5 flex flex-col gap-2 sm:mb-8 sm:grid sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end sm:gap-x-4 sm:gap-y-1.5">
        <h1 className="min-w-0 break-words text-[22px] font-bold leading-tight tracking-tight text-[#14161F] sm:text-[28px]">
          {title}
        </h1>
        {description && (
          <div className="gp-page-header-desc min-w-0 text-[13px] leading-5 text-[#5B6075] sm:col-start-1 sm:row-start-2">
            {description}
          </div>
        )}
        {actions && (
          <div className="mt-1 flex w-full flex-wrap items-center gap-2 sm:col-start-2 sm:row-span-2 sm:row-start-1 sm:mt-0 sm:w-auto sm:shrink-0 sm:justify-end sm:gap-3">
            {actions}
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="gp-page-header mb-5 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 sm:mb-8 sm:grid sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end sm:gap-x-4 sm:gap-y-1.5">
      <h1 className="min-w-0 max-w-full text-[22px] font-bold leading-tight tracking-tight text-[#14161F] sm:text-[28px] sm:break-words">
        {title}
      </h1>
      {actions && (
        <div className="order-2 flex shrink-0 flex-wrap items-center justify-end gap-2 sm:order-none sm:row-span-2 sm:gap-3">
          {actions}
        </div>
      )}
      {description && (
        <div className="gp-page-header-desc order-3 w-full min-w-0 text-[13px] leading-5 text-[#5B6075] sm:order-none sm:col-span-1 sm:w-auto">
          {description}
        </div>
      )}
    </div>
  );
}

export function Mono({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cx("font-mono text-[0.92em] tabular-nums", className)}>{children}</span>;
}

// ------------------------------------------------------------------ status
const PHASE_STYLE: Record<string, string> = {
  Running: "border-[#ABEFC6] bg-[#ECFDF3] text-[#067647]",
  Stopped: "border-[#E3E6F2] bg-[#F5F7FD] text-[#5B6075]",
  Failed: "border-[#FECDCA] bg-[#FEF3F2] text-[#B42318]",
};

const PHASE_STYLE_DARK: Record<string, string> = {
  Running: "border-[#34D399]/35 bg-[#064E3B]/75 text-[#A7F3D0]",
  Stopped: "border-white/20 bg-white/12 text-white/85",
  Failed: "border-[#FCA5A5]/40 bg-[#7F1D1D]/75 text-[#FECACA]",
};

export function StatusPill({
  phase,
  surface = "light",
  className,
}: {
  phase: string;
  surface?: "light" | "dark";
  className?: string;
}) {
  const isDark = surface === "dark";
  const style = isDark
    ? (PHASE_STYLE_DARK[phase] ?? "border-[#FCD34D]/35 bg-[#78350F]/75 text-[#FDE68A]")
    : (PHASE_STYLE[phase] ?? "border-[#FEDF89] bg-[#FFFAEB] text-[#B54708]");
  const dot =
    phase === "Running"
      ? isDark
        ? "bg-[#34D399]"
        : "bg-[#1F9D55]"
      : phase === "Failed"
        ? isDark
          ? "bg-[#F87171]"
          : "bg-[#D92D20]"
        : phase === "Stopped"
          ? isDark
            ? "bg-white/60"
            : "bg-[#9AA0B4]"
          : "bg-[#F79009] animate-pulse";
  const isRunning = phase === "Running";
  return (
    <span
      className={cx(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-medium",
        isDark && "backdrop-blur-sm",
        style,
        className,
      )}
    >
      <span className="relative inline-flex h-1.5 w-1.5 shrink-0">
        {isRunning && <span aria-hidden className={cx("gp-dot-halo absolute inset-0 rounded-full", dot)} />}
        <span className={cx("relative h-1.5 w-1.5 rounded-full", dot)} />
      </span>
      {phaseLabel(phase)}
    </span>
  );
}

export function Badge({
  children,
  tone = "neutral",
  className,
}: {
  children: ReactNode;
  tone?: "neutral" | "accent" | "success" | "warning" | "danger";
  className?: string;
}) {
  const tones = {
    neutral: "border-[#E3E6F2] bg-[#F5F7FD] text-[#3D4258]",
    accent: "border-[#C7D0FE] bg-[#EEF1FF] text-[#2B3AE8]",
    success: "border-[#ABEFC6] bg-[#ECFDF3] text-[#067647]",
    warning: "border-[#FEDF89] bg-[#FFFAEB] text-[#B54708]",
    danger: "border-[#FECDCA] bg-[#FEF3F2] text-[#B42318]",
  };
  return (
    <span
      className={cx(
        "inline-flex shrink-0 items-center whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-medium",
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Meter({
  label,
  used,
  max,
  format = (n) => String(Number.isInteger(n) ? n : n.toFixed(1)),
  unit = "",
  compact,
  headerLeft,
  headerRight,
  hideHeader,
  className,
  barClassName,
}: {
  label: string;
  used: number;
  max: number;
  format?: (n: number) => string;
  unit?: string;
  compact?: boolean;
  headerLeft?: ReactNode;
  headerRight?: ReactNode;
  hideHeader?: boolean;
  className?: string;
  barClassName?: string;
}) {
  const safeMax = max > 0 ? max : 0;
  const clampedUsed = safeMax > 0 ? Math.min(safeMax, Math.max(0, used)) : 0;
  const pct = safeMax > 0 ? Math.min(100, Math.max(0, (used / safeMax) * 100)) : 0;
  const color = pct >= 90 ? "bg-[#D92D20]" : pct >= 75 ? "bg-[#F79009]" : "bg-[var(--gp-accent)]";
  return (
    <div className={cx(compact && "min-w-[140px]", className)}>
      {!hideHeader && (
        <div className="flex items-baseline justify-between gap-1.5 whitespace-nowrap text-[13px]">
          {headerLeft ?? <span className="whitespace-nowrap text-[#5B6075]">{label}</span>}
          {headerRight ?? (
            <span className="whitespace-nowrap font-medium tabular-nums text-[#14161F]">
              {format(used)}
              <span className="text-[#8A90A6]">
                {" "}
                / {format(max)}
                {unit && ` ${unit}`}
              </span>
            </span>
          )}
        </div>
      )}
      <div
        className={cx(
          !/(?:^|\s)mt-/.test(barClassName || "") && (hideHeader ? "mt-0" : "mt-2"),
          "h-1.5 overflow-hidden rounded-full bg-[#E7EAF5]",
          barClassName,
        )}
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={safeMax}
        aria-valuenow={clampedUsed}
      >
        <div className={cx("h-full rounded-full transition-[width] duration-500", color)} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------- forms
const hasUtility = (re: RegExp, cls?: string) => !!cls && re.test(cls);
const HEIGHT_RE = /(?:^|\s)h-(?:\d|auto|full|fit|min|max|\[)/;
const WIDTH_RE = /(?:^|\s)w-(?:\d|auto|full|fit|min|max|\[)/;
const RADIUS_RE = /(?:^|\s)rounded(?:-|\s|$)/;
const TEXT_SIZE_RE = /(?:^|\s)text-(?:xs|sm|base|lg|xl|\d*xl|\[[\d.]+(?:px|rem|em)\])(?=\s|$|\/)/;
const BG_COLOR_RE =
  /(?:^|\s)bg-(?:white|black|transparent|\[[^\]]+\]|(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d+)/;
const BORDER_COLOR_RE =
  /(?:^|\s)border-(?:white|black|transparent|\[[^\]]+\]|(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d+)/;
const PX_RE = /(?:^|\s)px-(?:\d|\[)/;

const fieldInteraction =
  "block border text-[#14161F] placeholder:text-[#8A90A6] transition-[border-color,background-color,box-shadow] hover:border-[#B8C0E6] focus:border-[var(--gp-accent)] focus:outline-none focus:ring-4 focus:ring-[var(--gp-accent-soft)] disabled:bg-[#F5F7FD] disabled:text-[#8A90A6]";

function buildFieldClass(className?: string, extra?: string, withDefaultHeight = true): string {
  return cx(
    fieldInteraction,
    withDefaultHeight && !hasUtility(HEIGHT_RE, className) && "h-9",
    !hasUtility(WIDTH_RE, className) && "w-full",
    !hasUtility(RADIUS_RE, className) && "rounded-lg",
    !hasUtility(BORDER_COLOR_RE, className) && "border-[#D5DAEE]",
    !hasUtility(BG_COLOR_RE, className) && "bg-white",
    !hasUtility(PX_RE, className) && "px-3",
    !hasUtility(TEXT_SIZE_RE, className) && "text-[14px]",
    extra,
    className,
  );
}

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  variant?: "default" | "bare";
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { className, type, variant = "default", ...rest },
  ref,
) {
  const { t } = useWebI18n();
  const [revealed, setRevealed] = useState(false);
  const isPassword = type === "password";
  if (!isPassword) {
    if (variant === "bare") {
      return (
        <input
          ref={ref}
          type={type}
          className={cx(
            "min-w-0 bg-transparent text-[#14161F] placeholder:text-[#8A90A6] focus:outline-none disabled:text-[#8A90A6]",
            className,
          )}
          {...rest}
        />
      );
    }
    return <input ref={ref} type={type} className={buildFieldClass(className)} {...rest} />;
  }
  return (
    <div className="relative w-full">
      <input
        ref={ref}
        type={revealed ? "text" : "password"}
        className={buildFieldClass(className, "pr-9")}
        {...rest}
      />
      <button
        type="button"
        tabIndex={-1}
        aria-label={revealed ? t("隐藏内容") : t("查看内容")}
        title={revealed ? t("隐藏内容") : t("查看内容")}
        onClick={() => setRevealed((v) => !v)}
        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-[#8A90A6] transition hover:bg-[#F2F4FB] hover:text-[#14161F]"
      >
        {revealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
      </button>
    </div>
  );
});

export interface SearchInputProps extends Omit<InputProps, "value" | "onChange"> {
  value: string;
  onValueChange: (next: string) => void;
}

/**
 * IME-safe search input: buffers CJK composition text locally and commits filter updates
 * only after composition ends, preventing empty-state flicker and layout jump while typing pinyin.
 */
export const SearchInput = forwardRef<HTMLInputElement, SearchInputProps>(function SearchInput(
  { value, onValueChange, onCompositionStart, onCompositionEnd, type = "search", ...rest },
  ref,
) {
  const [draft, setDraft] = useState(value);
  const composingRef = useRef(false);

  useEffect(() => {
    if (!composingRef.current) {
      setDraft(value);
    }
  }, [value]);

  return (
    <Input
      ref={ref}
      type={type}
      value={draft}
      onChange={(e) => {
        const next = e.target.value;
        setDraft(next);
        if (!composingRef.current) {
          onValueChange(next);
        }
      }}
      onCompositionStart={(e) => {
        composingRef.current = true;
        onCompositionStart?.(e);
      }}
      onCompositionEnd={(e) => {
        composingRef.current = false;
        const next = e.currentTarget.value;
        setDraft(next);
        onValueChange(next);
        onCompositionEnd?.(e);
      }}
      {...rest}
    />
  );
});

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select(
  { className, children, style, ...rest },
  ref,
) {
  return (
    <select
      ref={ref}
      className={buildFieldClass(className, "gp-select pr-9")}
      style={style}
      {...rest}
    >
      {children}
    </select>
  );
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function Textarea({ className, ...rest }, ref) {
    return <textarea ref={ref} className={buildFieldClass(className, "py-2.5", false)} {...rest} />;
  },
);

export function Field({
  label,
  hint,
  error,
  children,
  htmlFor,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  children: ReactNode;
  htmlFor?: string;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="block text-[13px] font-medium text-[#3D4258]">
        {label}
      </label>
      {children}
      {error ? (
        <p className="text-[13px] text-[#B42318]">{error}</p>
      ) : hint ? (
        <p className="text-[13px] text-[#8A90A6]">{hint}</p>
      ) : null}
    </div>
  );
}

// -------------------------------------------------------------- segmented
export function Segmented<T extends string>({
  items,
  value,
  onChange,
  label,
  size = "md",
  className,
}: {
  items: Array<{ value: T; label: ReactNode; disabled?: boolean; title?: string }>;
  value: T;
  onChange: (v: T) => void;
  label: string;
  size?: "sm" | "md";
  className?: string;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const segId = useId();

  useEffect(() => {
    const activeBtn = listRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    activeBtn?.scrollIntoView({ block: "nearest", inline: "nearest", container: "nearest" } as ScrollIntoViewOptions);
  }, [value]);

  const sm = size === "sm";

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label={label}
      className={cx(
        "inline-flex max-w-full flex-nowrap overflow-x-auto rounded-lg bg-[#EEF0F7] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        sm ? "gap-0.5 p-0.5" : "gap-0.5 p-1",
        className,
      )}
    >
      {items.map((it) => {
        const active = it.value === value;
        return (
          <button
            key={it.value}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={it.disabled}
            title={it.title}
            onClick={() => {
              if (!it.disabled) onChange(it.value);
            }}
            className={cx(
              "relative inline-flex flex-none items-center gap-1.5 whitespace-nowrap rounded-md font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40",
              sm ? "h-7 px-2.5 text-xs" : "h-7 px-3 text-xs sm:px-3.5 sm:text-[13px]",
              active ? "text-[#14161F]" : "text-[#5B6075] hover:text-[#14161F] disabled:hover:text-[#5B6075]",
              focusRing,
            )}
          >
            {active && (
              <motion.span
                layoutId={`seg-${segId}`}
                transition={{ type: "spring", stiffness: 540, damping: 38 }}
                aria-hidden
                className="absolute inset-0 rounded-md border border-[#E3E6F2]/80 bg-white shadow-[0_1px_3px_rgba(20,22,31,0.08)]"
              />
            )}
            <span className="relative z-10 inline-flex items-center gap-1.5">{it.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function PageTabs<T extends string>({
  items,
  value,
  onChange,
  label,
  actions,
  className,
}: {
  items: ReadonlyArray<{ value: T; label: ReactNode; disabled?: boolean; title?: string }>;
  value: T;
  onChange: (v: T) => void;
  label: string;
  actions?: ReactNode;
  className?: string;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const indicatorId = useId();

  useEffect(() => {
    const activeBtn = listRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    activeBtn?.scrollIntoView({ block: "nearest", inline: "nearest", container: "nearest" } as ScrollIntoViewOptions);
  }, [value]);

  return (
    <div
      className={cx(
        "flex flex-col gap-2.5 sm:min-h-[44px] sm:flex-row sm:flex-wrap sm:items-end sm:justify-between sm:gap-x-4 sm:gap-y-0 sm:border-b sm:border-[#E3E6F2]",
        className,
      )}
    >
      <div
        ref={listRef}
        role="tablist"
        aria-label={label}
        className="flex max-w-full items-end gap-5 overflow-x-auto border-b border-[#E3E6F2] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:-mb-px sm:gap-6 sm:border-b-0"
      >
        {items.map((it) => {
          const active = it.value === value;
          return (
            <button
              key={it.value}
              type="button"
              role="tab"
              aria-selected={active}
              disabled={it.disabled}
              title={it.title}
              onClick={() => {
                if (!it.disabled) onChange(it.value);
              }}
              className={cx(
                "relative shrink-0 cursor-pointer whitespace-nowrap pb-2.5 pt-2 text-[13px] transition-colors disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gp-accent-soft)]",
                active
                  ? "font-semibold text-[#14161F]"
                  : "font-medium text-[#5B6075] hover:text-[#14161F]",
              )}
            >
              {it.label}
              {active && (
                <motion.span
                  layoutId={`pt-${indicatorId}`}
                  transition={{ type: "spring", stiffness: 520, damping: 38 }}
                  aria-hidden
                  className="absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-[var(--gp-accent)]"
                />
              )}
            </button>
          );
        })}
      </div>
      {actions && (
        <div className="flex w-full min-w-0 flex-wrap items-center gap-2 pb-1 sm:ml-auto sm:w-auto sm:shrink-0 sm:pb-1.5">
          {actions}
        </div>
      )}
    </div>
  );
}

export interface CardTabItem<T extends string> {
  value: T;
  label: ReactNode;
  danger?: boolean;
  separated?: boolean;
}

export function CardTabs<T extends string>({
  value,
  onChange,
  items,
  label,
  actions,
  className,
}: {
  value: T;
  onChange: (v: T) => void;
  items: Array<CardTabItem<T>>;
  label: string;
  actions?: ReactNode;
  className?: string;
}) {
  const indicatorId = useId();
  return (
    <div
      className={cx(
        "flex flex-col border-b border-[#EEF0F7] lg:min-h-[52px] lg:flex-row lg:flex-nowrap lg:items-center lg:justify-between lg:gap-4 lg:px-6",
        className,
      )}
    >
      <div
        role="tablist"
        aria-label={label}
        className={cx(
          "flex min-w-0 max-w-full flex-1 items-end gap-5 overflow-x-auto px-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden lg:-mb-px lg:gap-6 lg:px-0",
          Boolean(actions) && "border-b border-[#EEF0F7] lg:border-b-0",
        )}
      >
        {items.map((item, idx) => {
          const active = item.value === value;
          const showSep = idx > 0 && (item.separated || item.danger);
          return (
            <Fragment key={item.value}>
              {showSep && <span className="h-3.5 w-px shrink-0 bg-[#E3E6F2]" aria-hidden />}
              <button
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onChange(item.value)}
                className={cx(
                  "relative shrink-0 cursor-pointer whitespace-nowrap py-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 sm:py-3.5",
                  item.danger
                    ? active
                      ? "font-semibold text-[#B42318] focus-visible:ring-[#D92D20]/30"
                      : "font-medium text-[#B42318]/80 hover:text-[#B42318] focus-visible:ring-[#D92D20]/30"
                    : active
                      ? "font-semibold text-[#14161F] focus-visible:ring-[var(--gp-accent-soft)]"
                      : "font-medium text-[#5B6075] hover:text-[#14161F] focus-visible:ring-[var(--gp-accent-soft)]",
                )}
              >
                {item.label}
                {active && (
                  <motion.span
                    layoutId={`ct-${indicatorId}`}
                    transition={{ type: "spring", stiffness: 520, damping: 38 }}
                    aria-hidden
                    className={cx(
                      "absolute inset-x-0 bottom-0 h-[2px] rounded-full",
                      item.danger ? "bg-[#D92D20]" : "bg-[var(--gp-accent)]",
                    )}
                  />
                )}
              </button>
            </Fragment>
          );
        })}
      </div>
      {actions && (
        <div className="flex w-full min-w-0 flex-wrap items-center justify-end gap-2 px-4 py-2.5 lg:w-auto lg:shrink-0 lg:flex-nowrap lg:px-0 lg:py-0">
          {actions}
        </div>
      )}
    </div>
  );
}

export function Switch({
  id,
  checked,
  onChange,
  label,
  disabled,
  className,
}: {
  id?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx(
        "relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        checked ? "bg-[var(--gp-accent)]" : "bg-[#D5DAEE]",
        focusRing,
        className,
      )}
    >
      <span
        aria-hidden
        className={cx(
          "pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow-[0_2px_6px_rgba(20,22,31,0.2)] transition-transform",
          checked ? "translate-x-5" : "translate-x-0",
        )}
      />
    </button>
  );
}

// ------------------------------------------------------------------- misc
export async function copyToClipboard(text: string): Promise<boolean> {
  if (!text || typeof window === "undefined") return false;
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall back to textarea execCommand below
    }
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-9999px";
    ta.style.left = "-9999px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function CopyButton({
  text,
  label = trWeb("复制"),
  className,
}: {
  text: string;
  label?: string;
  className?: string;
}) {
  const { t } = useWebI18n();
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      aria-label={done ? t("已复制") : label}
      title={done ? t("已复制") : label}
      onClick={(e) => {
        e.stopPropagation();
        e.preventDefault();
        void copyToClipboard(text).then((ok) => {
          if (ok) {
            setDone(true);
            setTimeout(() => setDone(false), 1600);
          }
        });
      }}
      className={cx(
        "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#8A90A6] transition-colors hover:bg-[var(--gp-accent-soft)] hover:text-[var(--gp-accent)] active:scale-[0.95]",
        focusRing,
        className,
      )}
    >
      {done ? <Check className="gp-icon-pop h-3.5 w-3.5 text-[#1F9D55]" /> : <Copy className="h-3.5 w-3.5" />}
    </button>
  );
}

export function ListSurface({
  children,
  size = "md",
  className,
}: {
  children: ReactNode;
  size?: "sm" | "md";
  className?: string;
}) {
  return (
    <div
      className={cx(
        "flex flex-col",
        size === "sm" ? "sm:min-h-[180px]" : "sm:min-h-[320px]",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function EmptyState({
  image = "/landing/features/connect.jpg",
  icon,
  title,
  body,
  action,
  size = "md",
  className,
}: {
  image?: string | null;
  icon?: ReactNode;
  title: ReactNode;
  body?: ReactNode;
  action?: ReactNode;
  size?: "sm" | "md";
  className?: string;
}) {
  return (
    <div
      className={cx(
        "flex flex-1 flex-col items-center justify-center px-5 text-center sm:px-6",
        size === "sm"
          ? "min-h-[168px] py-8 sm:min-h-[180px]"
          : "min-h-[clamp(280px,42dvh,380px)] py-9 sm:min-h-[320px] sm:py-10",
        className,
      )}
    >
      {image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={image}
          alt=""
          className="mb-5 h-28 w-28 rounded-full object-cover [mask-image:radial-gradient(closest-side,#000_65%,transparent)]"
        />
      ) : icon ? (
        <div
          className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-[#F4F6FB] text-[#8A90A6]"
          aria-hidden
        >
          {icon}
        </div>
      ) : null}
      <h3 className="text-[15px] font-medium text-[#14161F]">{title}</h3>
      {body && <p className="mt-1.5 max-w-[42ch] text-sm text-[#5B6075]">{body}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx("gp-skeleton rounded-xl", className)} />;
}

export function Modal({
  open,
  onClose,
  title,
  description,
  subheader,
  children,
  footer,
  width = "max-w-lg",
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  subheader?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  width?: string;
}) {
  const { t } = useWebI18n();
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onCloseRef.current();
    document.addEventListener("keydown", onKey);
    const first = panelRef.current?.querySelector<HTMLElement>(
      'input:not([disabled]):not([type="hidden"]), textarea:not([disabled])',
    );
    (first ?? panelRef.current)?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      prev?.focus?.();
    };
  }, [open]);

  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-3 sm:p-4">
      <div className="absolute inset-0 bg-[#14161F]/30 backdrop-blur-[2px]" onClick={onClose} />
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={cx(
          "gp-modal-in relative flex max-h-[86dvh] w-full flex-col rounded-2xl bg-white shadow-[0_40px_80px_-30px_rgba(20,22,31,0.5)] outline-none",
          width,
        )}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[#EEF0F7] px-4 py-3.5 sm:gap-4 sm:px-6 sm:py-4">
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="line-clamp-2 text-base font-semibold text-[#14161F] [overflow-wrap:anywhere]">
              {title}
            </h2>
            {description && <p className="mt-0.5 text-xs text-[#5B6075] [overflow-wrap:anywhere]">{description}</p>}
          </div>
          <IconButton label={t("关闭")} onClick={onClose} data-close className="bg-transparent">
            <X className="h-4 w-4" />
          </IconButton>
        </div>
        {subheader && (
          <div className="shrink-0 border-b border-[#EEF0F7] bg-white px-4 py-3 sm:px-6 sm:py-3.5">{subheader}</div>
        )}
        {children && (
          <div className="gp-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-gutter:stable] px-4 py-3.5 sm:px-6 sm:py-4">
            {children}
          </div>
        )}
        {footer && (
          <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-[#EEF0F7] px-4 py-3 sm:gap-3 sm:px-6 sm:py-3.5">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({
  open,
  title,
  body,
  children,
  confirmLabel,
  danger,
  loading,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: ReactNode;
  body?: ReactNode;
  children?: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { t } = useWebI18n();
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !loading) onCloseRef.current();
    };
    document.addEventListener("keydown", onKey);
    const first = panelRef.current?.querySelector<HTMLElement>("button");
    first?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      prev?.focus?.();
    };
  }, [open, loading]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div className="gp-fade-in fixed inset-0 z-[90] flex items-center justify-center p-3 sm:p-4">
      <div
        className="absolute inset-0 bg-[#14161F]/28 backdrop-blur-[2px]"
        onClick={() => {
          if (!loading) onClose();
        }}
      />
      <div
        ref={panelRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="gp-modal-in relative w-full max-w-[420px] rounded-2xl border border-[#E3E6F2]/90 bg-white p-5 shadow-[0_32px_70px_-24px_rgba(20,22,31,0.45)] sm:p-6"
      >
        <div className="flex items-start gap-3.5">
          {danger ? (
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#FEF3F2] text-[#D92D20] ring-1 ring-[#FEE4E2]">
              <AlertTriangle className="h-5 w-5" aria-hidden="true" />
            </div>
          ) : (
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--gp-accent-soft)] text-[var(--gp-accent)]">
              <Info className="h-5 w-5" aria-hidden="true" />
            </div>
          )}
          <div className="min-w-0 flex-1 pt-0.5">
            <h2 id={titleId} className="text-[15.5px] font-semibold leading-snug text-[#14161F]">
              {title}
            </h2>
            {body && (
              <p className="mt-2 text-[13px] leading-relaxed text-[#5B6075]">{body}</p>
            )}
            {children && <div className="mt-3">{children}</div>}
          </div>
        </div>
        <div className="mt-5 flex flex-wrap items-center justify-end gap-2 sm:mt-6 sm:gap-2.5">
          <Button variant="secondary" disabled={loading} onClick={onClose}>
            {t("取消")}
          </Button>
          <Button
            variant={danger ? "danger-solid" : "primary"}
            loading={loading}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export interface MenuItem {
  label: string;
  icon?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

/** Three-dot overflow menu rendered via a portal so overflow-x-auto / overflow-hidden tables never clip it. */
export function MoreMenu({
  items,
  label = trWeb("更多操作"),
  align = "right",
  disabled,
  className,
}: {
  items: MenuItem[];
  label?: string;
  align?: "left" | "right";
  disabled?: boolean;
  className?: string;
}) {
  const triggerId = useId();
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{
    top?: number;
    bottom?: number;
    left?: number;
    right?: number;
  } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const enterOnOpenRef = useRef(false);
  const hasNativeFocusGroup =
    typeof HTMLElement !== "undefined" && "focusGroup" in HTMLElement.prototype;
  const hasAnyIcon = items.some((x) => Boolean(x.icon));

  const focusItem = useCallback((target: "first" | "last" | number) => {
    const el = menuRef.current;
    if (!el) return;
    const buttons = Array.from(el.querySelectorAll<HTMLButtonElement>("button")).filter(
      (btn) => !btn.disabled && btn.getAttribute("aria-disabled") !== "true",
    );
    if (buttons.length === 0) return;
    if (target === "first") {
      buttons[0]?.focus({ preventScroll: true });
    } else if (target === "last") {
      buttons[buttons.length - 1]?.focus({ preventScroll: true });
    } else {
      buttons[target]?.focus({ preventScroll: true });
    }
  }, []);

  const updatePosition = useCallback(() => {
    const el = ref.current;
    if (!el || typeof window === "undefined") return;
    const rect = el.getBoundingClientRect();
    const estimatedHeight = items.length * 40 + 24;
    const spaceBelow = window.innerHeight - rect.bottom;
    const openUpward = spaceBelow < estimatedHeight && rect.top > spaceBelow;

    const estimatedWidth = 200;
    const preferRight = align === "right" && rect.right >= estimatedWidth + 8;

    setCoords({
      ...(openUpward
        ? { bottom: Math.max(8, window.innerHeight - rect.top + 8) }
        : { top: rect.bottom + 8 }),
      ...(preferRight
        ? { right: Math.max(8, window.innerWidth - rect.right) }
        : { left: Math.max(8, Math.min(rect.left, window.innerWidth - estimatedWidth - 8)) }),
    });
  }, [align, items.length]);

  useEffect(() => {
    if (!open) return;
    updatePosition();
    let rafId = 0;
    if (enterOnOpenRef.current) {
      enterOnOpenRef.current = false;
      rafId = window.requestAnimationFrame(() => focusItem("first"));
    }
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!ref.current?.contains(target) && !menuRef.current?.contains(target)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus({ preventScroll: true });
      } else if (e.key === "Tab") {
        setOpen(false);
      }
    };
    const onFocusIn = (e: FocusEvent) => {
      const target = e.target as Node | null;
      if (target && !ref.current?.contains(target) && !menuRef.current?.contains(target)) {
        setOpen(false);
      }
    };
    const onScrollOrResize = () => updatePosition();
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("focusin", onFocusIn);
    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("focusin", onFocusIn);
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
    };
  }, [open, updatePosition, focusItem]);

  if (items.length === 0) return null;

  return (
    <div ref={ref} className="relative inline-flex" onClick={(e) => e.stopPropagation()}>
      <IconButton
        ref={triggerRef}
        id={triggerId}
        label={label}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            if (!open) {
              enterOnOpenRef.current = true;
              updatePosition();
              setOpen(true);
            } else {
              focusItem("first");
            }
          }
        }}
        onClick={(e) => {
          if (!open) {
            enterOnOpenRef.current = e.detail === 0;
            updatePosition();
          }
          setOpen((o) => !o);
        }}
        className={cx(open && "bg-[#E3E7FA] text-[#2B3AE8]", className)}
      >
        <MoreHorizontal className="h-4 w-4" />
      </IconButton>
      {open &&
        coords &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            role={hasNativeFocusGroup ? undefined : "menu"}
            aria-labelledby={triggerId}
            {...({ focusgroup: "menu nomemory" } as Record<string, string>)}
            style={coords}
            onClick={(e) => e.stopPropagation()}
            onKeyDownCapture={(e) => {
              if (hasNativeFocusGroup) return;
              if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
              const container = menuRef.current;
              if (!container) return;
              const enabledButtons = Array.from(
                container.querySelectorAll<HTMLButtonElement>("button"),
              ).filter((btn) => !btn.disabled && btn.getAttribute("aria-disabled") !== "true");
              if (enabledButtons.length === 0) return;
              const current = enabledButtons.indexOf(
                document.activeElement as HTMLButtonElement,
              );
              let next = 0;
              if (e.key === "Home") {
                next = 0;
              } else if (e.key === "End") {
                next = enabledButtons.length - 1;
              } else if (current < 0) {
                next = e.key === "ArrowUp" ? enabledButtons.length - 1 : 0;
              } else {
                next =
                  (current + (e.key === "ArrowUp" ? -1 : 1) + enabledButtons.length) %
                  enabledButtons.length;
              }
              e.preventDefault();
              e.stopPropagation();
              enabledButtons[next]?.focus({ preventScroll: true });
            }}
            className="gp-popover-in fixed z-[110] min-w-[168px] rounded-2xl border border-[#E3E6F2] bg-white p-1.5 shadow-[0_20px_40px_-20px_rgba(20,22,31,0.35)]"
          >
            {items.map((it) => (
              <button
                key={it.label}
                type="button"
                role={hasNativeFocusGroup ? undefined : "menuitem"}
                disabled={it.disabled}
                onPointerMove={(e) => {
                  if (!it.disabled && document.activeElement !== e.currentTarget) {
                    e.currentTarget.focus({ preventScroll: true, focusVisible: false } as FocusOptions);
                  }
                }}
                onClick={(e) => {
                  const fromPointer = e.detail > 0;
                  setOpen(false);
                  triggerRef.current?.focus({
                    preventScroll: true,
                    ...(fromPointer ? { focusVisible: false } : {}),
                  } as FocusOptions);
                  it.onSelect();
                }}
                className={cx(
                  "flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                  it.danger
                    ? "text-[#D92D20] hover:bg-[#FEF3F2] focus:bg-[#FEF3F2]"
                    : "text-[#14161F] hover:bg-[#F1F3FB] focus:bg-[#F1F3FB]",
                  focusRing,
                )}
              >
                {hasAnyIcon && (
                  <span
                    className="inline-flex h-4 w-4 shrink-0 items-center justify-center"
                    aria-hidden="true"
                  >
                    {it.icon}
                  </span>
                )}
                {it.label}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}
