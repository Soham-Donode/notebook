import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Check, ChevronDown } from './Icons';

export interface LiquidGlassSelectOption {
  id: string;
  label: string;
  subtitle?: string;
  icon?: ReactNode;
}

interface LiquidGlassSelectProps {
  options: LiquidGlassSelectOption[];
  value: string | null;
  onChange: (id: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  headerLabel?: string;
  isOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  editingId?: string | null;
  renderEditingLabel?: (option: LiquidGlassSelectOption) => ReactNode;
  renderOptionAccessory?: (option: LiquidGlassSelectOption) => ReactNode;
  footer?: ReactNode;
  menuClassName?: string;
  triggerClassName?: string;
}

const LIQUID_SPRING = {
  type: 'spring' as const,
  stiffness: 460,
  damping: 32,
  mass: 0.78,
};

export function LiquidGlassSelect({
  options,
  value,
  onChange,
  placeholder = 'Select…',
  ariaLabel,
  headerLabel,
  isOpen: controlledOpen,
  onOpenChange,
  editingId = null,
  renderEditingLabel,
  renderOptionAccessory,
  footer,
  menuClassName = '',
  triggerClassName = '',
}: LiquidGlassSelectProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const isOpen = controlledOpen !== undefined ? controlledOpen : uncontrolledOpen;
  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
  };

  const reduceMotion = useReducedMotion();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const uid = useId().replace(/:/g, '');
  const listboxId = `lg-listbox-${uid}`;

  const selectedIndex = Math.max(
    0,
    options.findIndex((opt) => opt.id === value)
  );
  const [highlightedIndex, setHighlightedIndex] = useState<number>(selectedIndex);

  useEffect(() => {
    if (isOpen) {
      const idx = options.findIndex((opt) => opt.id === value);
      setHighlightedIndex(idx >= 0 ? idx : 0);
    }
  }, [isOpen, value, options]);

  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !editingId) {
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, editingId]);

  const activeOption = options.find((opt) => opt.id === value) ?? null;

  const handleTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (options.length === 0) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!isOpen) {
        setOpen(true);
        return;
      }
      setHighlightedIndex((prev) =>
        event.key === 'ArrowDown'
          ? (prev + 1) % options.length
          : (prev - 1 + options.length) % options.length
      );
    } else if (event.key === 'Home' && isOpen) {
      event.preventDefault();
      setHighlightedIndex(0);
    } else if (event.key === 'End' && isOpen) {
      event.preventDefault();
      setHighlightedIndex(options.length - 1);
    } else if ((event.key === 'Enter' || event.key === ' ') && isOpen && !editingId) {
      event.preventDefault();
      const target = options[highlightedIndex];
      if (target) {
        onChange(target.id);
        setOpen(false);
      }
    }
  };

  return (
    <div ref={rootRef} className="relative min-w-0 flex-1">
      {/* Liquid Glass Trigger Capsule */}
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listboxId : undefined}
        aria-label={ariaLabel ?? activeOption?.label ?? placeholder}
        onClick={() => setOpen(!isOpen)}
        onKeyDown={handleTriggerKeyDown}
        className={`liquid-glass-trigger ${triggerClassName}`}
        data-open={isOpen}
      >
        <span className="liquid-glass-sheen" aria-hidden="true" />
        <span className="relative z-[1] flex min-w-0 flex-1 items-center gap-2">
          {activeOption?.icon && (
            <span className="shrink-0 opacity-75">{activeOption.icon}</span>
          )}
          <span className="truncate text-[13px] font-medium tracking-[-0.01em]">
            {activeOption?.label ?? placeholder}
          </span>
        </span>
        <motion.span
          aria-hidden="true"
          animate={{ rotate: isOpen ? 180 : 0 }}
          transition={reduceMotion ? { duration: 0.1 } : LIQUID_SPRING}
          className="relative z-[1] flex shrink-0 items-center opacity-70"
        >
          <ChevronDown size={14} />
        </motion.span>
      </button>

      {/* Concentric Crystal Liquid Glass Dropdown Surface */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel ?? headerLabel ?? 'Options'}
            aria-activedescendant={
              options[highlightedIndex] ? `${listboxId}-${options[highlightedIndex].id}` : undefined
            }
            initial={
              reduceMotion
                ? { opacity: 0 }
                : { opacity: 0, scaleX: 0.9, scaleY: 0.78, y: -14, filter: 'blur(6px)' }
            }
            animate={
              reduceMotion
                ? { opacity: 1 }
                : { opacity: 1, scaleX: 1, scaleY: 1, y: 0, filter: 'blur(0px)' }
            }
            exit={
              reduceMotion
                ? { opacity: 0, transition: { duration: 0.12 } }
                : {
                    opacity: 0,
                    scaleX: 0.92,
                    scaleY: 0.82,
                    y: -10,
                    filter: 'blur(4px)',
                    transition: { duration: 0.16, ease: [0.32, 0, 0.67, 0] },
                  }
            }
            transition={LIQUID_SPRING}
            style={{ transformOrigin: 'top center' }}
            className={`liquid-glass-popover ${menuClassName}`}
          >
            <span className="liquid-glass-sheen" aria-hidden="true" />

            <div className="relative z-[1]">
              {headerLabel && (
                <div className="px-3 pt-1 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                  {headerLabel}
                </div>
              )}

              <div className="space-y-0.5">
                {options.map((opt, idx) => {
                  const isSelected = opt.id === value;
                  const isHighlighted = idx === highlightedIndex;
                  const isEditing = editingId === opt.id;

                  return (
                    <div
                      key={opt.id}
                      id={`${listboxId}-${opt.id}`}
                      role="option"
                      aria-selected={isSelected}
                      onMouseEnter={() => setHighlightedIndex(idx)}
                      onClick={() => {
                        if (!isEditing) {
                          onChange(opt.id);
                          setOpen(false);
                        }
                      }}
                      className={`group/opt relative flex min-h-10 w-full cursor-pointer items-center justify-between rounded-xl px-3 py-2 text-left transition-colors ${
                        isSelected
                          ? 'font-medium text-neutral-950 dark:text-white'
                          : 'text-neutral-700 dark:text-neutral-200/90'
                      }`}
                    >
                      {/* Concentric Sliding Pill Indicator */}
                      {isHighlighted && (
                        <motion.div
                          layoutId={`lg-pill-${uid}`}
                          aria-hidden="true"
                          transition={
                            reduceMotion
                              ? { duration: 0.08 }
                              : { type: 'spring', stiffness: 500, damping: 35 }
                          }
                          className="liquid-glass-active-pill"
                        />
                      )}

                      <div className="relative z-[1] mr-1.5 flex min-w-0 flex-1 items-center gap-2.5">
                        {opt.icon && (
                          <span
                            className={`shrink-0 transition-opacity ${
                              isSelected ? 'opacity-95' : 'opacity-50 group-hover/opt:opacity-80'
                            }`}
                          >
                            {opt.icon}
                          </span>
                        )}

                        {isEditing && renderEditingLabel ? (
                          <div className="min-w-0 flex-1">{renderEditingLabel(opt)}</div>
                        ) : (
                          <div className="flex min-w-0 flex-col">
                            <span className="truncate text-[13px] leading-tight">
                              {opt.label}
                            </span>
                            {opt.subtitle && (
                              <span className="truncate text-[10px] text-neutral-500 dark:text-neutral-400">
                                {opt.subtitle}
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="relative z-[2] flex shrink-0 items-center gap-1">
                        {renderOptionAccessory?.(opt)}
                        {isSelected && (
                          <Check
                            size={13}
                            strokeWidth={2.4}
                            className="shrink-0 text-neutral-900 dark:text-white"
                          />
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {footer && (
                <div className="mt-1 border-t border-black/[0.06] pt-1 dark:border-white/[0.08]">
                  {footer}
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
