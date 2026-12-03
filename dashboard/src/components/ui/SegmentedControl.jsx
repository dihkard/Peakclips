/**
 * The single option-toggle group.
 * Calibrated 8px radius controls with hairline active state and 16px stroke-1.5 icons.
 *
 * Props:
 *  - options: [{ value, label, icon?, hint?, disabled? }]
 *  - value: selected value (or array when multi)
 *  - onChange(value)
 *  - multi: allow multiple selections (value must be an array)
 *  - columns: grid column count (default: options.length, capped at 4)
 *  - size: 'sm' | 'md'
 */
export default function SegmentedControl({ options, value, onChange, multi = false, columns, size = 'md' }) {
  const cols = columns || Math.min(options.length, 4);
  const isActive = (v) => (multi ? Array.isArray(value) && value.includes(v) : value === v);

  const toggle = (v) => {
    if (!multi) return onChange(v);
    const arr = Array.isArray(value) ? value : [];
    onChange(arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
  };

  const pad = size === 'sm' ? 'px-2.5 py-1.5 min-h-[32px]' : 'px-3 py-2 min-h-[36px]';

  // Responsive tracks: `cols` columns when they fit, wrapping to fewer on
  // narrow containers so options never crush below a readable width.
  const minCol = size === 'sm' ? 48 : 88;
  const gridTemplateColumns = `repeat(auto-fill, minmax(max(${minCol}px, calc((100% - ${(cols - 1) * 4}px) / ${cols})), 1fr))`;

  return (
    <div className="grid gap-1" style={{ gridTemplateColumns }} role={multi ? 'group' : 'radiogroup'}>
      {options.map((opt) => {
        const active = isActive(opt.value);
        return (
          <button
            key={opt.value}
            type="button"
            role={multi ? 'checkbox' : 'radio'}
            aria-checked={active}
            disabled={opt.disabled}
            onClick={() => toggle(opt.value)}
            className={`${pad} rounded-input border text-xs flex flex-col items-center justify-center gap-1
              transition-[background-color,border-color,color] duration-short ease-out
              ${active
                ? 'bg-raised border-white/[0.18] text-ink shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                : 'bg-paper2 border-rule text-muted hover:text-ink2 hover:border-rule2'}
              disabled:opacity-40 disabled:cursor-not-allowed`}
          >
            {opt.icon && (
              <span
                className={`inline-flex items-center justify-center [&_svg]:w-4 [&_svg]:h-4 [&_svg]:[stroke-width:1.5] ${
                  active ? 'text-ink' : 'text-muted'
                }`}
              >
                {opt.icon}
              </span>
            )}
            <span className="font-medium leading-4">{opt.label}</span>
            {opt.hint && (
              <span className="text-[12px] leading-4 text-muted font-normal tracking-normal">
                {opt.hint}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
