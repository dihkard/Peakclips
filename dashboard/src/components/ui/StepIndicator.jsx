import { Check } from 'lucide-react';

/**
 * The single wizard stepper — shared by ThumbnailStudio and SaaShortsTab.
 * Matching 8px radii, hairline active state, 16px strokeWidth={1.5} icons, sentence case labels.
 *
 * Props:
 *  - steps: (string | { label: string })[]
 *  - current: index of the active step
 *  - onStepClick(index)? — optional, only past steps are clickable
 */
export default function StepIndicator({ steps, current, onStepClick }) {
  const safeSteps = Array.isArray(steps) ? steps : [];
  if (safeSteps.length === 0) return null;

  const activeIndex = Math.max(0, Math.min(current || 0, safeSteps.length - 1));
  const getLabel = (item) => (typeof item === 'string' ? item : item?.label || '');
  const activeLabel = getLabel(safeSteps[activeIndex]);

  return (
    <div className="w-full">
      {/* Compact mobile progress: explicit active step label alongside compact step indicators */}
      <div className="sm:hidden flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs font-medium text-ink tabular-nums min-w-0">
          <span className="font-mono text-muted">
            Step {activeIndex + 1} of {safeSteps.length}
          </span>
          {activeLabel && (
            <>
              <span className="text-muted mx-1.5" aria-hidden="true">·</span>
              <span>{activeLabel}</span>
            </>
          )}
        </div>
        <ol className="flex items-center gap-1.5 shrink-0" aria-label="Progress">
          {safeSteps.map((item, i) => {
            const label = getLabel(item);
            const done = i < activeIndex;
            const active = i === activeIndex;
            const clickable = done && typeof onStepClick === 'function';
            return (
              <li key={`${label}-${i}`}>
                <button
                  type="button"
                  disabled={!clickable}
                  onClick={() => clickable && onStepClick(i)}
                  aria-label={`Step ${i + 1}: ${label}`}
                  aria-current={active ? 'step' : undefined}
                  title={label}
                  className={`w-7 h-7 rounded-input border flex items-center justify-center font-mono text-xs tabular-nums transition-[background-color,border-color,color] duration-short ease-out ${
                    active
                      ? 'bg-raised border-white/[0.18] text-ink shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                      : done
                        ? 'bg-paper2 border-rule text-ok'
                        : 'bg-paper border-rule text-muted'
                  } ${clickable ? 'cursor-pointer hover:border-rule2' : 'cursor-default'}`}
                >
                  {done ? <Check size={16} strokeWidth={1.5} /> : i + 1}
                </button>
              </li>
            );
          })}
        </ol>
      </div>

      {/* Desktop horizontal stepper */}
      <ol className="hidden sm:flex items-center w-full" aria-label="Progress">
        {safeSteps.map((item, i) => {
          const label = getLabel(item);
          const done = i < activeIndex;
          const active = i === activeIndex;
          const clickable = done && typeof onStepClick === 'function';
          return (
            <li key={`${label}-${i}`} className={`flex items-center ${i < safeSteps.length - 1 ? 'flex-1' : ''}`}>
              <button
                type="button"
                disabled={!clickable}
                onClick={() => clickable && onStepClick(i)}
                className={`flex items-center gap-2 shrink-0 rounded-input transition-colors duration-short ease-out ${
                  clickable ? 'cursor-pointer hover:text-ink' : 'cursor-default'
                }`}
                aria-label={`Step ${i + 1}: ${label}`}
                aria-current={active ? 'step' : undefined}
              >
                <span
                  className={`w-8 h-8 rounded-input border flex items-center justify-center font-mono text-xs tabular-nums transition-[background-color,border-color,color] duration-short ease-out ${
                    active
                      ? 'bg-raised border-white/[0.18] text-ink shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                      : done
                        ? 'bg-paper2 border-rule text-ok'
                        : 'bg-paper border-rule text-muted'
                  }`}
                >
                  {done ? <Check size={16} strokeWidth={1.5} /> : i + 1}
                </span>
                <span
                  className={`text-xs font-medium tracking-normal leading-4 ${
                    active ? 'text-ink' : done ? 'text-ink2' : 'text-muted'
                  }`}
                >
                  {label}
                </span>
              </button>
              {i < safeSteps.length - 1 && (
                <span
                  className={`h-px flex-1 mx-3 ${done ? 'bg-rule2' : 'bg-rule'}`}
                  aria-hidden="true"
                />
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
