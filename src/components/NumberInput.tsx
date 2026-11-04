import { groupDecimalInput } from '../../shared/money';
import { useEffect, useRef, useState, type ComponentProps } from 'react';

/** Grouping is visual only: change handlers and FormData receive an ungrouped number. */
export function NumberInput({
  name,
  value,
  defaultValue,
  onChange,
  min,
  max,
  step = 1,
  ...props
}: Omit<ComponentProps<'input'>, 'type' | 'value' | 'defaultValue'> & {
  value?: string | number;
  defaultValue?: string | number;
}) {
  const [internal, setInternal] = useState(String(defaultValue ?? ''));
  const raw = String(value ?? internal);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const n = Number(raw),
      lower = Number(min ?? 0),
      increment = Number(step);
    const invalid =
      raw !== '' &&
      (!Number.isFinite(n) ||
        (min !== undefined && n < Number(min)) ||
        (max !== undefined && n > Number(max)) ||
        (step !== 'any' &&
          increment > 0 &&
          Math.abs((n - lower) / increment - Math.round((n - lower) / increment)) > 0.000001));
    ref.current?.setCustomValidity(invalid ? 'יש להזין מספר בטווח ובדיוק המותרים' : '');
  }, [raw, min, max, step]);
  const display = groupDecimalInput(raw);
  return (
    <>
      {name && <input type="hidden" name={name} value={raw} disabled={props.disabled} />}
      <input
        {...props}
        ref={ref}
        type="text"
        inputMode="decimal"
        dir="ltr"
        value={display}
        pattern="-?[0-9,]+(\.[0-9]+)?"
        onChange={(event) => {
          const next = event.target.value.replaceAll(',', '');
          if (!/^-?\d*(\.\d*)?$/.test(next)) return;
          setInternal(next);
          event.target.value = next;
          onChange?.(event);
        }}
      />
    </>
  );
}
